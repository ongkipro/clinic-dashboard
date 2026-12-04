-- HYG-AUDIT-47 and HYG-AUDIT-50 wave 12 (lane w12-vendor).
--
-- HYG-AUDIT-47 (PR-18): stock_vial_open_do (0165 body, its latest) closed a lapsed open vial as `lapsed` when a new vial of the same
-- batch opened in the same depot, without moving its remainder, so the lapsed contents stayed counted as sealed, fit stock. It now
-- refuses `ERR_VERSION_CONFLICT: a lapsed vial is open`; Buang Sisa Vial (stock_vial_dispose, approved) closes it and moves the
-- remainder out, then Buka Vial works. Nothing else in the body changes.
--
-- HYG-AUDIT-50 (vendor console P2 sweep), two console entry points and one reader:
--   * vendor_console_staff_roles: Tim Vendor "Ubah Peran" for the platform owner, the role half of vendor_staff_update_checked (0049)
--     with the member's current state, exactly as vendor_console_staff_state is its state half (self-change, last platform owner,
--     exited member, the role list and the 10-minute step-up refused and logged there; one log row per role added or removed).
--     Round 2 (REVIEW-W12 m2): the caller also sends the roles its editor showed (p_expected); when the member's current roles differ
--     the change is refused `stale_roles` (ERR_VERSION_CONFLICT, no lost update from a stale page), and a list equal to the current roles
--     changes nothing and is logged `unchanged` (a retry never logs a change that did not happen).
--   * vendor_console_ip_allowlist_set: Profil Vendor add / remove one console IP range for the platform owner (DEC-042, IAM-10), the
--     rules of vendor_ip_allowlist_set (0032: a valid CIDR no wider than /16 (IPv4) or /32 (IPv6), a label 2–80, no duplicate; round 2
--     (REVIEW-W12 m3): never an IPv4-mapped IPv6 range ::ffff:0:0/96, which vendor_ip_norm makes unmatchable) on the
--     console token with the authority re-check before every exit (0049 pattern) and the switch's lock (0146). Removing a range is
--     refused (`lockout`) when it holds the caller's current address and no other range does, so the caller cannot lock
--     themselves out.
--   * vendor_console_profile (0146 body): adds `allowlist` (cidr, label, added_at, mine) for the editor.

-- HYG-AUDIT-47: Buka Vial (0165 body) refuses while a lapsed vial of the batch is open in that depot.
CREATE OR REPLACE FUNCTION public.stock_vial_open_do(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_batch uuid, p_depot uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  b public.stock_batches;
  i public.stock_items;
  v public.opened_vials;
  v_held numeric;
  v_id uuid;
  v_now timestamptz;
BEGIN
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = p_tenant AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> p_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.depots d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.id = p_depot) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: depot not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO i FROM public.stock_items x WHERE x.tenant_id = b.tenant_id AND x.id = b.item_id;
  IF i.vial_size IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not a vial item' USING ERRCODE = '22023';
  END IF;
  IF public.stock_unfit_reason(b) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: %', public.stock_unfit_reason(b) USING ERRCODE = 'P0422';
  END IF;
  SELECT h.quantity INTO v_held FROM public.batch_holdings h WHERE h.tenant_id = p_tenant AND h.depot_id = p_depot AND h.batch_id = b.id FOR UPDATE;
  SELECT * INTO v FROM public.opened_vials x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id AND x.depot_id = p_depot AND x.state = 'open' FOR UPDATE;
  v_now := clock_timestamp(); -- HYG-016: one clock read, after the row locks; closed_at, opened_at and use_by share it
  IF FOUND THEN
    -- Round 3 (REVIEW-W10 M1): a vial waiting for its Buang Sisa Vial decision is not closed by a new opening (its waste posts on approval).
    IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = v.tenant_id AND x.vial_id = v.id AND x.state = 'pending_approval') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: the vial waits for its disposal decision' USING ERRCODE = '55000';
    END IF;
    IF public.stock_vial_unfit(v) IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a vial of this batch is already open' USING ERRCODE = '55000';
    END IF;
    -- HYG-AUDIT-47: a lapsed vial is never closed by a new opening (its remainder would stay counted as sealed, fit stock); the
    -- pharmacist wastes it first (Buang Sisa Vial, approved), which closes it and moves the remainder out.
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a lapsed vial is open' USING ERRCODE = '55000';
  END IF;
  IF coalesce(v_held, 0) <= 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the batch is empty' USING ERRCODE = 'P0422';
  END IF;
  INSERT INTO public.opened_vials (tenant_id, branch_id, batch_id, depot_id, opened_by, opened_as, opened_at, use_by, remaining)
  VALUES (b.tenant_id, b.branch_id, b.id, p_depot, p_staff, p_role, v_now, v_now + make_interval(hours => i.opened_use_hours), least(i.vial_size, v_held))
  RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'opened_vial', v_id, 'success', 'stock_vial_opened');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_vial_open_do(uuid, uuid, uuid, text, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_staff_roles(p_token text, p_ip text, p_staff uuid, p_roles text[], p_expected text[]) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
  g record;
  s public.vendor_staff;
  v_roles text[] := ARRAY['platform_owner'];
  v_now text[];
  v_res jsonb;
BEGIN
  SELECT * INTO v FROM public.vendor_session(p_token);
  IF v.account_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', 'no_session');
  END IF;
  -- The lock every vendor staff change takes, before reading the member: a concurrent change either finishes first (and is read
  -- here) or waits, so it is never overwritten (as vendor_console_staff_state reads the roles).
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
  SELECT * INTO g FROM public.vendor_guard(v.account_id, p_ip, v_roles, 'vendor_staff_update', NULL, p_staff, v.second_factor_at, interval '10 minutes');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  SELECT * INTO s FROM public.vendor_staff x WHERE x.id = p_staff;
  -- An existing, other, not exited member: the editor's view must be current, and an equal list is a logged no-op. Everything else
  -- (unknown member, oneself, exited, an invalid list) is refused and logged by vendor_staff_update_checked.
  IF s.id IS NOT NULL AND s.id <> g.staff_id AND s.state <> 'exited' THEN
    v_now := ARRAY(SELECT r.role FROM public.vendor_staff_roles r WHERE r.staff_id = s.id ORDER BY 1);
    IF p_expected IS NULL OR ARRAY(SELECT DISTINCT x FROM unnest(p_expected) x ORDER BY 1) IS DISTINCT FROM v_now THEN
      PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'vendor_staff_update', NULL, p_staff, 'denied', 'stale_roles', p_ip);
      v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'stale_roles');
      PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
      RETURN v_res;
    END IF;
    IF ARRAY(SELECT DISTINCT x FROM unnest(p_roles) x ORDER BY 1) IS NOT DISTINCT FROM v_now THEN
      PERFORM public.vendor_log(g.staff_id, v.account_id, g.role, 'vendor_staff_update', NULL, p_staff, 'success', 'unchanged', p_ip);
      v_res := jsonb_build_object('ok', true, 'unchanged', true);
      PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
      RETURN v_res;
    END IF;
  END IF;
  RETURN public.vendor_staff_update_checked(p_token, v.account_id, p_ip, v.second_factor_at, p_staff, p_roles, s.state);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_staff_roles(text, text, uuid, text[], text[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_staff_roles(text, text, uuid, text[], text[]) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_ip_allowlist_set(p_token text, p_ip text, p_cidr text, p_label text, p_add boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  v_roles text[] := ARRAY['platform_owner'];
  v_cidr text;
  v_res jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_ip_allowlist', 0));
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'vendor_ip_allowlist', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  BEGIN
    v_cidr := CASE WHEN p_cidr ~ '^[0-9A-Fa-f:.]{2,45}/[0-9]{1,3}$' THEN p_cidr::cidr::text END;
  EXCEPTION WHEN others THEN
    v_cidr := NULL;
  END;
  IF p_add IS NULL OR v_cidr IS NULL OR (p_add AND length(btrim(coalesce(p_label, ''))) NOT BETWEEN 2 AND 80) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'denied', 'invalid_input', p_ip);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', CASE WHEN v_cidr IS NULL THEN 'invalid_cidr' ELSE 'invalid_input' END);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  -- Round 2 (REVIEW-W12 m3): an IPv4-mapped IPv6 range never matches (vendor_ip_norm maps such callers to IPv4); write it as IPv4.
  IF p_add AND v_cidr::cidr <<= '::ffff:0:0/96'::cidr THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'denied', 'invalid_input', p_ip, v_cidr);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'mapped_range');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF p_add AND masklen(v_cidr::cidr) < (CASE family(v_cidr::cidr) WHEN 4 THEN 16 ELSE 32 END) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'denied', 'range_too_wide', p_ip, v_cidr);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'range_too_wide');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF p_add AND EXISTS (SELECT 1 FROM public.vendor_ip_allowlist a WHERE a.cidr = v_cidr) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'denied', 'already_present', p_ip, v_cidr);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'already_present');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF NOT p_add AND NOT EXISTS (SELECT 1 FROM public.vendor_ip_allowlist a WHERE a.cidr = v_cidr) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'denied', 'not_found', p_ip, v_cidr);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  -- No self-lockout: the caller's current address stays in some other range when this one holds it.
  IF NOT p_add AND coalesce(public.vendor_ip_norm(p_ip) <<= v_cidr::cidr, false)
     AND NOT EXISTS (SELECT 1 FROM public.vendor_ip_allowlist a WHERE a.cidr <> v_cidr AND public.vendor_ip_norm(p_ip) <<= a.cidr::cidr) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'denied', 'lockout', p_ip, v_cidr);
    v_res := jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'own_range');
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  IF p_add THEN
    INSERT INTO public.vendor_ip_allowlist (cidr, label) VALUES (v_cidr, btrim(p_label));
  ELSE
    DELETE FROM public.vendor_ip_allowlist WHERE cidr = v_cidr;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'vendor_ip_allowlist', NULL, NULL, 'success',
                            CASE WHEN p_add THEN 'added' ELSE 'removed' END, p_ip, v_cidr);
  v_res := jsonb_build_object('ok', true, 'cidr', v_cidr);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_ip_allowlist_set(text, text, text, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_ip_allowlist_set(text, text, text, text, boolean) TO clinic_vendor;--> statement-breakpoint

-- vendor_console_profile (0146 body) + allowlist.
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
    -- HYG-AUDIT-50: the ranges themselves, for the editor; `mine` marks a range holding the caller's current address.
    'allowlist', coalesce((SELECT jsonb_agg(jsonb_build_object('cidr', a.cidr, 'label', a.label, 'addedAt', a.added_at,
                                                               'mine', coalesce(public.vendor_ip_norm(p_ip) <<= a.cidr::cidr, false))
                                            ORDER BY a.added_at, a.cidr) FROM public.vendor_ip_allowlist a), '[]'::jsonb),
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
$$;
