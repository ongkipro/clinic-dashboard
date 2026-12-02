-- HYG-AUDIT-2 lane r3-vendor (R3): vendor console writers the audit found missing. Functions and grants, plus one platform singleton table (vendor_console_settings, A-01 switch).
-- Every new entry point takes the vendor session token (never an actor id), runs vendor_console_writer / vendor_console_guard
-- (vendor_guard: role, IP allowlist, step-up), logs every authenticated outcome in vendor_actions and re-reads the caller's
-- authority before each exit after its guard (HYG-008b; tests/rls/vendor-authority.test.ts structural rule).
--   A-01  DEC-042 / HYG-012 (1): vendor_console_settings.ip_enforced, OFF by default; vendor_ip_allowed admits every address
--         while off, and with it on behaves exactly as 0032 (an empty list denies). vendor_console_ip_enforcement_set switches it
--         (platform owner, step-up, logged). vendor_bootstrap accepts a NULL range (no first entry).
--   G-28  vendor_console_profile_save, vendor_console_residency_opinion_set (platform owner, 10-minute step-up; one
--         vendor_profile_changes row per changed field, as src/modules/vendor/profile/profile.ts does on the operator side).
--   A-19  vendor_console_evidence_submit / _decide (PR-97 vendor-level evidence: platform owner submits a document checksum,
--         ANOTHER platform owner approves; revoke by any platform owner). vendor_console_profile also lists the evidence rows.
--   G-03  vendor_console_support_list answers `mine` (the caller opened the session) so the console can offer Perpanjang /
--         Akhiri and the session banner for the caller's own sessions only.
--   G-04  vendor_console_lifecycle_request / _decide / _cancel / _list: PR-56/57 suspension, reactivation, exit through the
--         existing vendor_requests maker-checker rows (vendor_request_roles decides the requester roles; the platform owner
--         approves; requester <> approver). Approval never applies a request: tenant_lifecycle_apply_request (executor) does.
--   G-34  vendor_console_actions_list / _export answer `actorName` (vendor staff display name; service rows keep their role).

-- ── A-01 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- DEC-042 (1) / HYG-012 (1): an explicit enforcement switch, OFF by default, separate from the list's contents. Off: every
-- address passes. On: only listed ranges pass, and an EMPTY list denies everyone (fail closed, as in 0032). The switch is a
-- platform singleton the clinic app cannot reach; it is never deleted; it changes only through
-- vendor_console_ip_enforcement_set (platform owner, step-up, logged in vendor_actions) or a migration.
CREATE TABLE public.vendor_console_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  ip_enforced boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
ALTER TABLE public.vendor_console_settings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.vendor_console_settings FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.vendor_console_settings (id, ip_enforced) VALUES (1, false);--> statement-breakpoint
CREATE FUNCTION public.vendor_console_settings_keep() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'vendor_console_settings is a singleton that is never removed' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_settings_keep() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER vendor_console_settings_no_delete BEFORE DELETE ON public.vendor_console_settings FOR EACH ROW EXECUTE FUNCTION public.vendor_console_settings_keep();--> statement-breakpoint
CREATE TRIGGER vendor_console_settings_no_truncate BEFORE TRUNCATE ON public.vendor_console_settings FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_console_settings_keep();--> statement-breakpoint
ALTER TABLE public.vendor_console_settings ENABLE ALWAYS TRIGGER vendor_console_settings_no_delete;--> statement-breakpoint
ALTER TABLE public.vendor_console_settings ENABLE ALWAYS TRIGGER vendor_console_settings_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.vendor_console_settings', 'platform', 'vendor', '{}', 'vendor_console_ip_enforcement_set (platform owner, DEC-042)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.vendor_console_settings', 'never');--> statement-breakpoint

-- vendor_ip_allowed (0032) behind the switch. Signature, volatility, search_path and grants unchanged. With the switch on the
-- 0032 body applies unchanged (empty list or unparseable address → false). A missing settings row reads as ON (fail closed).
CREATE OR REPLACE FUNCTION public.vendor_ip_allowed(p_ip text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT coalesce((SELECT s.ip_enforced FROM public.vendor_console_settings s WHERE s.id = 1), true)
      OR coalesce((SELECT EXISTS (SELECT 1 FROM public.vendor_ip_allowlist a WHERE public.vendor_ip_norm(p_ip) <<= a.cidr::cidr)), false)
$$;--> statement-breakpoint

-- Akses Jaringan Konsol: turn enforcement on or off (platform owner, 10-minute step-up, reason, logged). Turning it on refuses
-- when the caller's own address is not listed (no self-lockout; an empty list therefore cannot be switched on from the console).
CREATE FUNCTION public.vendor_console_ip_enforcement_set(p_token text, p_ip text, p_on boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_ip_allowlist', 0));
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'vendor_ip_enforcement', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_on IS NULL OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_enforcement', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF p_on AND NOT EXISTS (SELECT 1 FROM public.vendor_ip_allowlist a WHERE public.vendor_ip_norm(p_ip) <<= a.cidr::cidr) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_enforcement', NULL, NULL, 'denied', 'lockout', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'lockout');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_console_settings SET ip_enforced = p_on, updated_at = now() WHERE id = 1;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_enforcement', NULL, NULL, 'success',
                            CASE WHEN p_on THEN 'enabled' ELSE 'disabled' END, p_ip);
  v_res := jsonb_build_object('ok', true, 'ipEnforced', p_on);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_ip_enforcement_set(text, text, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_ip_enforcement_set(text, text, boolean, text) TO clinic_vendor;--> statement-breakpoint

-- vendor_bootstrap (0032) with one change: a NULL range bootstraps without an allowlist entry (enforcement is off by default,
-- DEC-042). A non-NULL range is validated exactly as before.
CREATE OR REPLACE FUNCTION public.vendor_bootstrap(p_account uuid, p_name text, p_cidr text, p_label text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_id uuid;
  v_cidr text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
  IF EXISTS (SELECT 1 FROM public.vendor_staff) THEN
    PERFORM public.vendor_log(NULL, p_account, NULL, 'vendor_bootstrap', NULL, NULL, 'denied', 'already_bootstrapped', NULL);
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'already_bootstrapped');
  END IF;
  BEGIN
    v_cidr := p_cidr::cidr::text;
  EXCEPTION WHEN others THEN
    v_cidr := NULL;
  END;
  IF p_cidr IS NOT NULL AND (v_cidr IS NULL OR masklen(v_cidr::cidr) < (CASE family(v_cidr::cidr) WHEN 4 THEN 16 ELSE 32 END)
       OR length(btrim(coalesce(p_label, ''))) NOT BETWEEN 2 AND 80)
     OR length(btrim(coalesce(p_name, ''))) NOT BETWEEN 2 AND 120
     OR NOT EXISTS (SELECT 1 FROM public.auth_user WHERE id = p_account) THEN
    PERFORM public.vendor_log(NULL, p_account, NULL, 'vendor_bootstrap', NULL, NULL, 'denied', 'invalid_input', NULL);
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  PERFORM public.vendor_account_lock(p_account);
  IF public.vendor_account_has_unapproved_membership(p_account) THEN
    PERFORM public.vendor_log(NULL, p_account, NULL, 'vendor_bootstrap', NULL, NULL, 'denied', 'dual_identity_not_approved', NULL);
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'dual_identity_not_approved');
  END IF;
  INSERT INTO public.vendor_staff (account_id, display_name) VALUES (p_account, btrim(p_name)) RETURNING id INTO v_id;
  INSERT INTO public.vendor_staff_roles (staff_id, role) VALUES (v_id, 'platform_owner');
  IF v_cidr IS NOT NULL THEN
    INSERT INTO public.vendor_ip_allowlist (cidr, label) VALUES (v_cidr, btrim(p_label));
  END IF;
  PERFORM public.vendor_log(NULL, p_account, NULL, 'vendor_bootstrap', NULL, v_id, 'success', NULL, NULL, v_cidr);
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END
$$;--> statement-breakpoint

-- ── G-28 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Profil Vendor › Simpan Profil (UX-34, PR-55, DEC-018). p_fields: {field: value} over the nine identity fields; p_storage: the
-- full storage-location list or NULL to keep it. Values are validated here (the same rules as profile.ts TEXT_RULES); a saved
-- field leaves placeholder_fields. One vendor_profile_changes row per changed field, in this transaction.
CREATE FUNCTION public.vendor_console_profile_save(p_token text, p_ip text, p_fields jsonb, p_storage jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  p public.vendor_profile;
  v_roles text[] := ARRAY['platform_owner'];
  v_rules constant jsonb := jsonb_build_object(
    'legal_name', '^(PT|CV|Koperasi|Yayasan|Perum|Persero) [[:alnum:]][[:alnum:] .,&''()-]{1,119}$',
    'nib', '^[0-9]{13}$',
    'pse_number', '^[0-9A-Za-z./-]{4,60}$',
    'npwp', '^[0-9]{15,16}$',
    'meta_business_id', '^[0-9]{5,25}$',
    'website', '^https://[a-z0-9.-]+\.[a-z]{2,}(/[^[:space:]]*)?$',
    'privacy_url', '^https://[a-z0-9.-]+\.[a-z]{2,}(/[^[:space:]]*)?$',
    'support_email', '^[^[:space:]@]{1,64}@[a-z0-9.-]+\.[a-z]{2,}$',
    'support_phone', '^\+62[0-9]{8,13}$');
  v_kinds constant text[] := ARRAY['database','object_storage','backups','logs','error_tracking'];
  v_bad text;
  v_storage jsonb;
  v_changed integer := 0;
  k text;
  v text;
  v_old text;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'profile_save', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- Shape: an object of known string fields (possibly empty), an array of storage rows or NULL, a reason, at least one change.
  IF p_fields IS NULL OR jsonb_typeof(p_fields) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each(p_fields) e WHERE NOT v_rules ? e.key OR jsonb_typeof(e.value) <> 'string')
     OR p_storage IS NOT NULL AND (jsonb_typeof(p_storage) <> 'array' OR jsonb_array_length(p_storage) NOT BETWEEN 1 AND 10)
     OR (p_fields = '{}'::jsonb AND p_storage IS NULL)
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'profile_save', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  -- Values: the field rule; any bracket is a placeholder marker; invisible characters are never valid.
  SELECT e.key INTO v_bad FROM jsonb_each_text(p_fields) e
   WHERE btrim(e.value) !~ (v_rules ->> e.key) OR btrim(e.value) ~ '[][]' OR btrim(e.value) ~ '[​-‏⁠﻿]'
   ORDER BY e.key LIMIT 1;
  IF v_bad IS NULL AND p_storage IS NOT NULL AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_storage) l
        WHERE jsonb_typeof(l) <> 'object'
           OR (SELECT count(*) FROM jsonb_object_keys(l)) <> 4
           OR NOT (l ->> 'kind') = ANY (v_kinds)
           OR coalesce(l ->> 'country', '') !~ '^[A-Z]{2}$'
           OR coalesce(l ->> 'provider', '') !~ '^[A-Za-z0-9_ .-]{2,60}$'
           OR coalesce(l ->> 'region', '') !~ '^[A-Za-z0-9_ .-]{2,60}$') THEN
    v_bad := 'storage_locations';
  END IF;
  IF v_bad IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'profile_save', NULL, NULL, 'denied', 'invalid_' || v_bad, p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_' || v_bad);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  SELECT * INTO p FROM public.vendor_profile WHERE id = 1 FOR UPDATE;
  IF p.id IS NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'profile_save', NULL, NULL, 'denied', 'profile_missing', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'profile_missing');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  FOR k, v IN SELECT e.key, btrim(e.value) FROM jsonb_each_text(p_fields) e ORDER BY e.key LOOP
    v_old := to_jsonb(p) ->> k;
    CONTINUE WHEN v_old = v AND NOT k = ANY (p.placeholder_fields);
    EXECUTE format('UPDATE public.vendor_profile SET %I = $1, placeholder_fields = array_remove(placeholder_fields, $2), updated_at = now() WHERE id = 1', k)
      USING v, k;
    INSERT INTO public.vendor_profile_changes (actor_account_id, actor_role, field, old_value, new_value, reason)
    VALUES (w.account_id, w.role, k, to_jsonb(v_old), to_jsonb(v), btrim(p_reason));
    v_changed := v_changed + 1;
  END LOOP;
  IF p_storage IS NOT NULL THEN
    v_storage := (SELECT jsonb_agg(jsonb_build_object('kind', l ->> 'kind', 'provider', btrim(l ->> 'provider'), 'region', btrim(l ->> 'region'),
                                                      'country', l ->> 'country') ORDER BY o)
                    FROM jsonb_array_elements(p_storage) WITH ORDINALITY x(l, o));
    IF v_storage IS DISTINCT FROM p.storage_locations THEN
      UPDATE public.vendor_profile SET storage_locations = v_storage, updated_at = now() WHERE id = 1;
      INSERT INTO public.vendor_profile_changes (actor_account_id, actor_role, field, old_value, new_value, reason)
      VALUES (w.account_id, w.role, 'storage_locations', p.storage_locations, v_storage, btrim(p_reason));
      v_changed := v_changed + 1;
    END IF;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'profile_save', NULL, NULL, 'success', CASE WHEN v_changed = 0 THEN 'unchanged' END, p_ip);
  v_res := jsonb_build_object('ok', true, 'changed', v_changed);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_profile_save(text, text, jsonb, jsonb, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_profile_save(text, text, jsonb, jsonb, text) TO clinic_vendor;--> statement-breakpoint

-- H-02d: only the platform owner records the written residency opinion (reference, date, outcome) and the SHA-256 of the opinion
-- file (computed in the browser from the selected file; the file itself is kept outside the product, as with profile.ts). A later
-- opinion replaces it; both stay in vendor_profile_changes.
CREATE FUNCTION public.vendor_console_residency_opinion_set(p_token text, p_ip text, p_ref text, p_date date, p_outcome text, p_sha256 text,
                                                           p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  p public.vendor_profile;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'residency_opinion_set', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF coalesce(p_ref, '') !~ '^[A-Za-z0-9_ ./-]{3,80}$' OR p_date IS NULL OR p_date > (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date
     OR p_date < date '2000-01-01' OR p_outcome IS NULL OR p_outcome NOT IN ('positive','negative','inconclusive')
     OR coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$' OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'residency_opinion_set', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  SELECT * INTO p FROM public.vendor_profile WHERE id = 1 FOR UPDATE;
  IF p.id IS NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'residency_opinion_set', NULL, NULL, 'denied', 'profile_missing', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'profile_missing');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_profile SET residency_opinion_ref = btrim(p_ref), residency_opinion_date = p_date, residency_opinion_outcome = p_outcome,
         residency_opinion_set_by = w.account_id, residency_opinion_checksum = p_sha256, updated_at = now()
   WHERE id = 1;
  INSERT INTO public.vendor_profile_changes (actor_account_id, actor_role, field, old_value, new_value, reason)
  VALUES (w.account_id, w.role, 'residency_opinion',
          jsonb_build_object('residency_opinion_ref', p.residency_opinion_ref, 'residency_opinion_date', p.residency_opinion_date::text,
                             'residency_opinion_outcome', p.residency_opinion_outcome, 'residency_opinion_checksum', p.residency_opinion_checksum),
          jsonb_build_object('ref', btrim(p_ref), 'date', p_date::text, 'outcome', p_outcome, 'checksum', p_sha256), btrim(p_reason));
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'residency_opinion_set', NULL, NULL, 'success', p_outcome, p_ip, p_sha256);
  v_res := jsonb_build_object('ok', true);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_residency_opinion_set(text, text, text, date, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_residency_opinion_set(text, text, text, date, text, text, text) TO clinic_vendor;--> statement-breakpoint

-- ── A-19 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- PR-97 vendor-level evidence (DEC-027: the vendor console writes vendor items). Submit: a platform owner records the approved
-- document's SHA-256 (the document is kept by the vendor, as the table comment says) and its validity; the row goes to
-- `submitted` with the configuration version the obligation covers now (residency: the storage locations). The residency opinion
-- item must carry the checksum recorded on the profile (real_patient_gate compares them). Submitter = the newest successful
-- evidence_submit of that obligation in the append-only vendor log.
CREATE FUNCTION public.vendor_console_evidence_submit(p_token text, p_ip text, p_obligation text, p_sha256 text, p_valid_until date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  o public.compliance_obligations;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'evidence_submit', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO o FROM public.compliance_obligations WHERE key = p_obligation AND scope = 'vendor';
  IF o.key IS NULL OR coalesce(p_sha256, '') !~ '^[0-9a-f]{64}$'
     OR p_valid_until IS NOT NULL AND p_valid_until < (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'evidence_submit', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF o.key = 'vendor_residency_opinion'
     AND p_sha256 IS DISTINCT FROM (SELECT residency_opinion_checksum FROM public.vendor_profile WHERE id = 1) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'evidence_submit', NULL, NULL, 'denied', 'checksum_mismatch', p_ip, p_sha256);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'checksum_mismatch');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  INSERT INTO public.vendor_evidence_items AS v (obligation_key, state, valid_until, config_version, file_sha256, decided_by, updated_at)
  VALUES (o.key, 'submitted', p_valid_until, public.compliance_config_version(NULL, o.config_kind), p_sha256, NULL, now())
  ON CONFLICT (obligation_key) DO UPDATE
    SET state = 'submitted', valid_until = EXCLUDED.valid_until, config_version = EXCLUDED.config_version,
        file_sha256 = EXCLUDED.file_sha256, decided_by = NULL, updated_at = now();
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'evidence_submit', NULL, NULL, 'success', o.key, p_ip, p_sha256);
  v_res := jsonb_build_object('ok', true, 'state', 'submitted');
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_evidence_submit(text, text, text, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_evidence_submit(text, text, text, text, date) TO clinic_vendor;--> statement-breakpoint

-- Setujui / Tolak / Cabut. p_sha256: for approve and reject, the checksum the decider computed from the document it selected
-- (the console never sends the submitted value back), so a different document is refused (`stale`); for revoke, the shown one.
-- A submitted row without its logged submitter (owner-connection insert, restore) cannot be decided from the console.
-- Approve and reject: the row is `submitted` and the decider is not its submitter (PR-57 maker-checker); approve also needs the
-- covered configuration (and, for the residency opinion, the profile checksum) to be unchanged and the validity not past.
-- Revoke: an approved row; any platform owner (closing a gate needs no second person).
CREATE FUNCTION public.vendor_console_evidence_decide(p_token text, p_ip text, p_obligation text, p_sha256 text, p_decision text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  o public.compliance_obligations;
  e public.vendor_evidence_items;
  v_roles text[] := ARRAY['platform_owner'];
  v_submitter uuid;
  v_why text;
  v_action text := 'evidence_' || CASE p_decision WHEN 'approved' THEN 'approve' WHEN 'rejected' THEN 'reject' WHEN 'revoked' THEN 'revoke' ELSE 'decide' END;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO o FROM public.compliance_obligations WHERE key = p_obligation AND scope = 'vendor';
  SELECT * INTO e FROM public.vendor_evidence_items WHERE obligation_key = o.key FOR UPDATE;
  SELECT a.staff_id INTO v_submitter FROM public.vendor_actions a
   WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = o.key ORDER BY a.seq DESC LIMIT 1;
  v_why := CASE
    WHEN p_decision IS NULL OR p_decision NOT IN ('approved','rejected','revoked')
      OR p_decision <> 'approved' AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
    WHEN o.key IS NULL OR e.obligation_key IS NULL THEN 'not_found'
    WHEN e.file_sha256 IS DISTINCT FROM p_sha256 THEN 'stale'
    WHEN p_decision = 'revoked' AND e.state <> 'approved' THEN 'not_approved'
    WHEN p_decision <> 'revoked' AND e.state <> 'submitted' THEN 'already_decided'
    WHEN p_decision <> 'revoked' AND v_submitter IS NULL THEN 'not_found'
    WHEN p_decision <> 'revoked' AND v_submitter = w.staff_id THEN 'approver_is_requester'
    WHEN p_decision = 'approved' AND e.config_version IS DISTINCT FROM public.compliance_config_version(NULL, o.config_kind) THEN 'config_changed'
    WHEN p_decision = 'approved' AND o.key = 'vendor_residency_opinion'
      AND e.file_sha256 IS DISTINCT FROM (SELECT residency_opinion_checksum FROM public.vendor_profile WHERE id = 1) THEN 'checksum_mismatch'
    WHEN p_decision = 'approved' AND e.valid_until < (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN 'expired' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, NULL, NULL, 'denied', v_why, p_ip);
    v_res := jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT' WHEN 'not_found' THEN 'ERR_NOT_FOUND'
                                 WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER' ELSE 'ERR_VERSION_CONFLICT' END);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_evidence_items
     SET state = p_decision, decided_by = (SELECT display_name FROM public.vendor_staff WHERE id = w.staff_id), updated_at = now()
   WHERE obligation_key = o.key;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, NULL, NULL, 'success', o.key, p_ip, e.file_sha256);
  v_res := jsonb_build_object('ok', true, 'state', p_decision);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_evidence_decide(text, text, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_evidence_decide(text, text, text, text, text, text) TO clinic_vendor;--> statement-breakpoint

-- vendor_console_profile (0143) plus: the residency opinion checksum, the IP enforcement switch and list size, and the vendor
-- evidence rows (one per vendor obligation,
-- `missing` when none; `current` = the approval still covers the configuration; `mine` = the caller submitted it). Everything else
-- is the 0143 body.
CREATE OR REPLACE FUNCTION public.vendor_console_profile(p_token text, p_ip text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  p public.vendor_profile;
  v_roles text[] := ARRAY['platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'profile_read', NULL, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  SELECT * INTO p FROM public.vendor_profile WHERE id = 1;
  IF p.id IS NULL THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'profile_read', NULL, NULL, 'denied', 'profile_missing', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'profile_missing');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object(
    'ok', true,
    'profile', jsonb_build_object(
      'legalName', p.legal_name,
      'nib', p.nib,
      'pseNumber', p.pse_number,
      'npwp', p.npwp,
      'metaBusinessId', p.meta_business_id,
      'website', p.website,
      'privacyUrl', p.privacy_url,
      'supportEmail', p.support_email,
      'supportPhone', p.support_phone,
      'placeholderFields', to_jsonb(p.placeholder_fields),
      'storageLocations', p.storage_locations,
      'isPkp', p.is_pkp,
      'pkpEffectiveFrom', p.pkp_effective_from,
      'residencyOpinionOutcome', p.residency_opinion_outcome,
      'residencyOpinionDate', p.residency_opinion_date,
      'residencyOpinionRef', p.residency_opinion_ref,
      'residencyOpinionChecksum', p.residency_opinion_checksum,
      'updatedAt', p.updated_at
    ),
    'ipEnforced', coalesce((SELECT x.ip_enforced FROM public.vendor_console_settings x WHERE x.id = 1), true),
    'allowlistCount', (SELECT count(*) FROM public.vendor_ip_allowlist),
    'goLiveBlockers', to_jsonb(public.vendor_go_live_blockers()),
    'evidence', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'obligation', o.key, 'label', o.label, 'state', coalesce(e.state, 'missing'), 'validUntil', e.valid_until, 'sha256', e.file_sha256,
        'decidedBy', e.decided_by, 'updatedAt', e.updated_at,
        'current', e.config_version IS NOT DISTINCT FROM public.compliance_config_version(NULL, o.config_kind),
        'mine', (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success'
                  AND a.reason_code = o.key ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM g.staff_id AND e.state IS NOT NULL,
        'gates', coalesce((SELECT jsonb_agg(f.key ORDER BY f.key) FROM public.feature_gates f WHERE f.obligation_key = o.key), '[]'::jsonb))
        ORDER BY o.key)
        FROM public.compliance_obligations o LEFT JOIN public.vendor_evidence_items e ON e.obligation_key = o.key
       WHERE o.scope = 'vendor'), '[]'::jsonb)
  );
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'profile_read', NULL, NULL, 'success', 'read', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint

-- ── G-03 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- vendor_console_support_list (0049) plus `mine` (the caller opened the session), `tenant_name` (the session banner, UI-17) and
-- `kinds` (the supportable object kinds).
-- Everything else is the 0049 body.
CREATE OR REPLACE FUNCTION public.vendor_console_support_list(p_token text, p_ip text, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_resp jsonb;
  g record;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_support_list');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_resp := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'tenant_id', s.tenant_id, 'operator', v.display_name, 'purpose', s.purpose,
                                        'scope', to_jsonb(s.scope), 'state', CASE WHEN s.state = 'active' AND NOT public.support_session_live(s) THEN 'expired' ELSE s.state END,
                                        'requested_at', s.requested_at, 'ends_at', s.ends_at, 'extended', s.extended_at IS NOT NULL, 'end_reason', s.end_reason,
                                        'mine', s.opened_by = g.staff_id, 'tenant_name', (SELECT t.legal_name FROM public.tenants t WHERE t.id = s.tenant_id))
                     ORDER BY s.requested_at DESC)
      FROM public.support_sessions s JOIN public.vendor_staff v ON v.id = s.opened_by
     WHERE p_tenant IS NULL OR s.tenant_id = p_tenant), '[]'::jsonb),
    -- The object kinds a session may name (support_object_kinds, never the `never` class): the Ajukan Sesi form's choices.
    'kinds', coalesce((SELECT jsonb_agg(jsonb_build_object('table', k.table_name, 'class', k.support_class) ORDER BY k.support_class, k.table_name)
                         FROM public.support_object_kinds k WHERE k.support_class <> 'never'), '[]'::jsonb));
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_resp;
END
$function$;--> statement-breakpoint

-- ── G-04 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Ajukan Suspend / Aktifkan Kembali / Mulai Exit (19 §3 Tenant, PR-56/57). The requester roles come from vendor_request_roles
-- (suspension, exit: vendor finance or support; reactivation: platform owner). The tenant must be in the state the edge leaves
-- (tenant_lifecycle_apply_request checks again when it applies). One pending request per kind and tenant.
CREATE FUNCTION public.vendor_console_lifecycle_request(p_token text, p_ip text, p_tenant uuid, p_kind text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_kind text := CASE WHEN p_kind IN ('suspension','reactivation','exit') THEN p_kind END;
  v_roles text[] := coalesce(public.vendor_request_roles(CASE WHEN p_kind IN ('suspension','reactivation','exit') THEN p_kind END),
                             ARRAY['vendor_finance','support','platform_owner']);
  v_action text := 'lifecycle_request';
  v_state text;
  v_id uuid;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT lifecycle_state INTO v_state FROM public.tenants_registry WHERE id = p_tenant;
  IF v_kind IS NULL OR v_state IS NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, CASE WHEN v_state IS NOT NULL THEN p_tenant END, NULL, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 10 AND 500 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_input');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF NOT (v_kind = 'suspension' AND v_state = 'live' OR v_kind = 'reactivation' AND v_state = 'suspended'
          OR v_kind = 'exit' AND v_state IN ('live','suspended')) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'not_a_step', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'not_a_step');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_request:' || v_kind || ':' || p_tenant::text, 0));
  IF EXISTS (SELECT 1 FROM public.vendor_requests r WHERE r.kind = v_kind AND r.tenant_id = p_tenant AND r.state = 'pending') THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, NULL, 'denied', 'already_pending', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_IDEMPOTENCY_CONFLICT', 'reason', 'already_pending');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  INSERT INTO public.vendor_requests (kind, tenant_id, payload, reason, requested_by, requested_as)
  VALUES (v_kind, p_tenant, '{}'::jsonb, btrim(p_reason), w.staff_id, w.role) RETURNING id INTO v_id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, p_tenant, v_id, 'success', v_kind, p_ip);
  v_res := jsonb_build_object('ok', true, 'id', v_id);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_lifecycle_request(text, text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_lifecycle_request(text, text, uuid, text, text) TO clinic_vendor;--> statement-breakpoint

-- Setujui / Tolak (platform owner, never the requester; the requester must still be active in the role it asked as). Approval
-- does not apply the request: tenant_lifecycle_apply_request (clinic_executor) consumes it within 30 days.
CREATE FUNCTION public.vendor_console_lifecycle_decide(p_token text, p_ip text, p_request uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.vendor_requests;
  v_action text := 'lifecycle_decide';
  v_roles text[] := ARRAY['platform_owner'];
  v_why text;
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action,
                                                    (SELECT r.tenant_id FROM public.vendor_requests r WHERE r.id = p_request));
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO q FROM public.vendor_requests WHERE id = p_request FOR UPDATE;
  v_why := CASE
    WHEN q.id IS NULL OR q.kind NOT IN ('suspension','reactivation','exit') THEN 'not_found'
    WHEN q.requested_by = w.staff_id THEN 'approver_is_requester'
    WHEN q.state <> 'pending' THEN 'already_decided'
    WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN 'invalid_input'
    WHEN p_approve AND NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = q.requested_as
                                    WHERE v.id = q.requested_by AND v.state = 'active') THEN 'requester_inactive' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, q.tenant_id, CASE WHEN q.id IS NOT NULL THEN p_request END, 'denied', v_why, p_ip);
    v_res := jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                                 WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER' ELSE 'ERR_VERSION_CONFLICT' END);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_requests SET state = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = now(),
         decision_reason = NULLIF(btrim(p_reason), '')
   WHERE id = p_request;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, q.tenant_id, p_request, 'success',
                            CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  v_res := jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_lifecycle_decide(text, text, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_lifecycle_decide(text, text, uuid, boolean, text) TO clinic_vendor;--> statement-breakpoint

-- Batalkan: the requester withdraws its own pending lifecycle request.
CREATE FUNCTION public.vendor_console_lifecycle_cancel(p_token text, p_ip text, p_request uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.vendor_requests;
  v_roles text[] := ARRAY['vendor_finance','support','platform_owner'];
  v_res jsonb;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'lifecycle_cancel',
                                                    (SELECT r.tenant_id FROM public.vendor_requests r WHERE r.id = p_request));
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO q FROM public.vendor_requests WHERE id = p_request FOR UPDATE;
  IF q.id IS NULL OR q.kind NOT IN ('suspension','reactivation','exit') OR q.requested_by <> w.staff_id OR q.state <> 'pending' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_cancel', q.tenant_id, CASE WHEN q.id IS NOT NULL THEN p_request END, 'denied', 'not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.vendor_requests SET state = 'cancelled', decided_at = now() WHERE id = p_request;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'lifecycle_cancel', q.tenant_id, p_request, 'success', NULL, p_ip);
  v_res := jsonb_build_object('ok', true);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_lifecycle_cancel(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_lifecycle_cancel(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- The tenant's lifecycle requests (Detail Tenant › Siklus Hidup), every vendor role. Vendor staff names and the requests' own
-- reasons only (vendor data); no clinic rows.
CREATE FUNCTION public.vendor_console_lifecycle_list(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_lifecycle_list');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'reason', q.reason, 'state', q.state,
             'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.requested_by), 'requested_at', q.requested_at,
             'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = q.decided_by), 'decided_at', q.decided_at,
             'decision_reason', q.decision_reason, 'consumed', q.consumed_at IS NOT NULL, 'mine', q.requested_by = g.staff_id)
             ORDER BY q.requested_at DESC)
      FROM public.vendor_requests q WHERE q.tenant_id = p_tenant AND q.kind IN ('suspension','reactivation','exit')), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_lifecycle_list(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_lifecycle_list(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- ── G-34 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- vendor_console_actions_list (0143) plus `actorName`: the vendor staff display name of the row (NULL for service rows, whose
-- role names the service). Everything else is the 0143 body.
CREATE OR REPLACE FUNCTION public.vendor_console_actions_list(
  p_token text,
  p_ip text,
  p_tenant uuid DEFAULT NULL,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 100
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  v_roles text[] := ARRAY['platform_owner','vendor_auditor'];
  v_lim integer := greatest(1, least(coalesce(p_limit, 100), 200));
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'actions_read', p_tenant, NULL, v.second_factor_at, interval '12 hours');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  IF p_tenant IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) THEN
    PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'actions_read', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
    RETURN v_res;
  END IF;
  v_res := jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', q.id,
      'at', q.at,
      'actorName', q.actor_name,
      'actorRole', q.acting_role,
      'action', q.action,
      'tenantId', q.tenant_id,
      'tenantName', q.legal_name,
      'outcome', q.outcome,
      'reasonCode', q.reason_code,
      'clientIp', public._vendor_mask_ip(q.client_ip)
    ) ORDER BY q.at DESC, q.seq DESC)
    FROM (
      SELECT a.id, a.seq, a.at, vs.display_name AS actor_name, a.acting_role, a.action, a.tenant_id, t.legal_name, a.outcome, a.reason_code, a.client_ip
        FROM public.vendor_actions a
        LEFT JOIN public.tenants t ON t.id = a.tenant_id
        LEFT JOIN public.vendor_staff vs ON vs.id = a.staff_id
       WHERE (p_tenant IS NULL OR a.tenant_id = p_tenant)
         AND (p_from IS NULL OR a.at >= p_from)
         AND (p_to IS NULL OR a.at <= p_to)
       ORDER BY a.at DESC, a.seq DESC
       LIMIT v_lim
    ) q
  ), '[]'::jsonb));
  PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'actions_read', p_tenant, NULL, 'success', 'list', p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint

-- vendor_console_actions_export (0143) plus `actorName` (as the list). Everything else is the 0143 body.
CREATE OR REPLACE FUNCTION public.vendor_console_actions_export(
  p_token text,
  p_ip text,
  p_tenant uuid DEFAULT NULL,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner','vendor_auditor'];
  v_now timestamptz;
  v_recent integer;
  v_count integer;
  v_rows jsonb;
  v_res jsonb;
  v_tenant_exists boolean := false;
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'vendor_actions_export', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  IF p_tenant IS NOT NULL THEN
    SELECT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant) INTO v_tenant_exists;
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from > p_to THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', CASE WHEN v_tenant_exists THEN p_tenant ELSE NULL END, NULL, 'denied', 'invalid_range', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_range');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF p_tenant IS NOT NULL AND NOT v_tenant_exists THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', NULL, NULL, 'denied', 'tenant_not_found', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'tenant_not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_actions_export:' || w.account_id::text, 0));
  v_now := clock_timestamp();
  SELECT count(*) INTO v_recent
    FROM public.vendor_actions a
   WHERE a.account_id = w.account_id
     AND a.action = 'vendor_actions_export'
     AND a.outcome = 'success'
     AND a.at > v_now - interval '5 minutes';
  IF v_recent >= 5 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', p_tenant, NULL, 'denied', 'rate_limited', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_RATE_LIMITED', 'reason', 'rate_limited');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  WITH slice AS (
    SELECT a.id, a.seq, a.at, vs.display_name AS actor_name, a.acting_role, a.action, a.tenant_id, t.legal_name, a.outcome, a.reason_code, a.client_ip
      FROM public.vendor_actions a
      LEFT JOIN public.tenants t ON t.id = a.tenant_id
      LEFT JOIN public.vendor_staff vs ON vs.id = a.staff_id
     WHERE (p_tenant IS NULL OR a.tenant_id = p_tenant)
       AND (p_from IS NULL OR a.at >= p_from)
       AND (p_to IS NULL OR a.at <= p_to)
     ORDER BY a.at DESC, a.seq DESC
     LIMIT 10001
  )
  SELECT count(*)::int,
         CASE WHEN count(*) > 10000 THEN '[]'::jsonb
              ELSE coalesce(jsonb_agg(jsonb_build_object(
                'id', s.id,
                'at', s.at,
                'actorName', s.actor_name,
                'actorRole', s.acting_role,
                'action', s.action,
                'tenantId', s.tenant_id,
                'tenantName', s.legal_name,
                'outcome', s.outcome,
                'reasonCode', s.reason_code,
                'clientIp', public._vendor_mask_ip(s.client_ip)
              ) ORDER BY s.at DESC, s.seq DESC), '[]'::jsonb)
         END
    INTO v_count, v_rows
    FROM slice s;
  IF v_count > 10000 THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', p_tenant, NULL, 'denied', 'row_limit_exceeded', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_LIMIT_EXCEEDED', 'reason', 'row_limit_exceeded', 'count', v_count, 'max', 10000);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_actions_export', p_tenant, NULL, 'success', 'exported', p_ip);
  v_res := jsonb_build_object('ok', true, 'count', v_count, 'rows', v_rows);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;
