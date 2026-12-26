-- 0415_platform_account_recovery: a-join (IAM-15, ACCOUNT-FLOWS.md section 4). REVIEW_REQUIRED (auth, tenancy, vendor access).
-- An Owner, an account used in several clinics and a person of tim KlinikMu had no way back: 0181 refuses them on purpose and stays as it is.
-- Two people of KlinikMu open the access: one checks who the person is and asks, another Pemilik Platform approves and makes the link.
--   wanted   the clinic's Owner asked KlinikMu to help a staff member (nothing was checked yet)      24 hours
--   checked  a console person identified the caller and asks for approval                            24 hours
--   open     another Pemilik Platform approved; the link exists, only its SHA-256 is stored           30 minutes, once
--   used | rejected | cancelled | expired
-- Rules, checked when asked, when approved and again when used: asker, approver and the person are three different accounts; asker still holds the role
-- he asked with, approver still is a Pemilik Platform; the person is an active member (Owner, or an account used outside the clinic) of a clinic that is
-- not closed, or an active member of tim KlinikMu; one open request per account. A link of one host is unknown to the other host.
-- Told: the person and every Owner and Admin Pusat of every clinic of the account, when the link is made and when it is used; an audit row in each clinic.
-- Expand only: one table, one replaced function (vendor_home_queue, 0401 body plus three matters).

CREATE TABLE public.platform_recovery_requests (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  account_id uuid NOT NULL,
  tenant_id uuid,
  staff_id uuid,
  vendor_staff_id uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  state text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  expires_at timestamptz NOT NULL,
  wanted_by uuid,
  wanted_note text,
  asked_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  asked_as text,
  asked_at timestamptz,
  reached_by text,
  met_by text,
  identity_note text,
  approved_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  approved_at timestamptz,
  token_hash text,
  closed_at timestamptz,
  close_reason text,
  reviewed_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  reviewed_at timestamptz,
  CONSTRAINT platform_recovery_requests_token_key UNIQUE (token_hash),
  CONSTRAINT platform_recovery_requests_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff (tenant_id, id) ON DELETE restrict,
  CONSTRAINT platform_recovery_requests_wanted_fk FOREIGN KEY (tenant_id, wanted_by) REFERENCES public.staff (tenant_id, id) ON DELETE restrict,
  CONSTRAINT platform_recovery_requests_person_check CHECK (
    (vendor_staff_id IS NULL) = (staff_id IS NOT NULL) AND (tenant_id IS NULL) = (staff_id IS NULL) AND (vendor_staff_id IS NULL OR wanted_by IS NULL)),
  CONSTRAINT platform_recovery_requests_state_check CHECK (state IN ('wanted','checked','open','used','rejected','cancelled','expired')),
  CONSTRAINT platform_recovery_requests_wanted_check CHECK (
    (wanted_by IS NULL) = (wanted_note IS NULL) AND (wanted_note IS NULL OR length(btrim(wanted_note)) BETWEEN 10 AND 300) AND (state <> 'wanted' OR wanted_by IS NOT NULL)),
  CONSTRAINT platform_recovery_requests_asked_check CHECK (
    num_nulls(asked_by, asked_as, asked_at, reached_by, met_by, identity_note) IN (0, 6) AND (state NOT IN ('checked','open','used') OR asked_by IS NOT NULL)
    AND (reached_by IS NULL OR reached_by IN ('phone','whatsapp','email','in_person')) AND (met_by IS NULL OR met_by IN ('video','in_person'))
    AND (identity_note IS NULL OR length(btrim(identity_note)) BETWEEN 10 AND 300)),
  CONSTRAINT platform_recovery_requests_approved_check CHECK (
    num_nulls(approved_by, approved_at, token_hash) IN (0, 3) AND (state NOT IN ('open','used') OR approved_by IS NOT NULL)
    AND (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$') AND (approved_by IS NULL OR approved_by <> asked_by AND approved_by IS DISTINCT FROM vendor_staff_id)
    AND (state <> 'open' OR expires_at <= approved_at + interval '30 minutes')),
  CONSTRAINT platform_recovery_requests_self_check CHECK (asked_by IS NULL OR vendor_staff_id IS NULL OR asked_by <> vendor_staff_id),
  CONSTRAINT platform_recovery_requests_closed_check CHECK (
    (state IN ('wanted','checked','open')) = (closed_at IS NULL) AND (close_reason IS NULL OR length(btrim(close_reason)) BETWEEN 3 AND 300)
    AND (reviewed_by IS NULL) = (reviewed_at IS NULL) AND (reviewed_by IS NULL OR state = 'used'))
);--> statement-breakpoint
CREATE UNIQUE INDEX platform_recovery_requests_one_open ON public.platform_recovery_requests USING btree (account_id) WHERE state IN ('wanted','checked','open');--> statement-breakpoint
CREATE INDEX platform_recovery_requests_tenant_idx ON public.platform_recovery_requests USING btree (tenant_id, created_at);--> statement-breakpoint
CREATE INDEX platform_recovery_requests_created_idx ON public.platform_recovery_requests USING btree (created_at);--> statement-breakpoint

-- Who, where and each step already taken never change; a request only moves forward; a used one is reviewed once.
CREATE FUNCTION public.platform_recovery_requests_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'platform recovery requests are never deleted' USING ERRCODE = '42501';
  END IF;
  IF (NEW.id, NEW.account_id, NEW.tenant_id, NEW.staff_id, NEW.vendor_staff_id, NEW.created_at, NEW.wanted_by, NEW.wanted_note)
     IS DISTINCT FROM (OLD.id, OLD.account_id, OLD.tenant_id, OLD.staff_id, OLD.vendor_staff_id, OLD.created_at, OLD.wanted_by, OLD.wanted_note)
     OR (OLD.asked_by IS NOT NULL AND (NEW.asked_by, NEW.asked_as, NEW.asked_at, NEW.reached_by, NEW.met_by, NEW.identity_note)
         IS DISTINCT FROM (OLD.asked_by, OLD.asked_as, OLD.asked_at, OLD.reached_by, OLD.met_by, OLD.identity_note))
     OR (OLD.approved_by IS NOT NULL AND (NEW.approved_by, NEW.approved_at, NEW.token_hash) IS DISTINCT FROM (OLD.approved_by, OLD.approved_at, OLD.token_hash))
     OR (OLD.closed_at IS NOT NULL AND (NEW.closed_at, NEW.close_reason, NEW.expires_at) IS DISTINCT FROM (OLD.closed_at, OLD.close_reason, OLD.expires_at))
     OR NOT (CASE OLD.state
          WHEN 'wanted' THEN NEW.state IN ('checked','rejected','cancelled','expired')
          WHEN 'checked' THEN NEW.state IN ('open','rejected','cancelled','expired')
          WHEN 'open' THEN NEW.state IN ('used','cancelled','expired')
          WHEN 'used' THEN NEW.state = 'used' AND OLD.reviewed_by IS NULL AND NEW.reviewed_by IS NOT NULL
          ELSE false END) THEN
    RAISE EXCEPTION 'a platform recovery request only moves forward' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_requests_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER platform_recovery_requests_guard BEFORE UPDATE OR DELETE ON public.platform_recovery_requests FOR EACH ROW EXECUTE FUNCTION public.platform_recovery_requests_guard();--> statement-breakpoint
ALTER TABLE public.platform_recovery_requests ENABLE ALWAYS TRIGGER platform_recovery_requests_guard;--> statement-breakpoint
CREATE TRIGGER platform_recovery_requests_no_truncate BEFORE TRUNCATE ON public.platform_recovery_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.platform_recovery_requests ENABLE ALWAYS TRIGGER platform_recovery_requests_no_truncate;--> statement-breakpoint
ALTER TABLE public.platform_recovery_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.platform_recovery_requests FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.platform_recovery_requests', 'platform', 'vendor', '{}', 'vendor_console_recovery_*, account_recovery_help_*, platform_recovery_use_* (src/modules/vendor/recovery)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.platform_recovery_requests', 'never');--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('platform_recovery_issued', 'KlinikMu membuat tautan pemulihan akses', '{owner,admin_pusat}', '{account_recovery}', false),
  ('platform_recovery_used', 'Akses akun dipulihkan lewat KlinikMu', '{owner,admin_pusat}', '{account_recovery}', false);--> statement-breakpoint

-- ── Helpers: run by the entry points only ──────────────────────────────────────────────────────────────────────────────────────────
-- Why this person cannot be recovered here, or NULL. A single-clinic staff member without Owner goes to the clinic's Owner (0181).
CREATE FUNCTION public.platform_recovery_target(p_tenant uuid, p_staff uuid, p_vendor_staff uuid, p_account uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE
    WHEN p_vendor_staff IS NOT NULL THEN
      CASE WHEN NOT EXISTS (SELECT 1 FROM public.vendor_staff v WHERE v.id = p_vendor_staff AND v.account_id = p_account AND v.state = 'active') THEN 'person_inactive' END
    WHEN NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                      WHERE s.tenant_id = p_tenant AND s.id = p_staff AND m.account_id = p_account
                        AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())) THEN 'person_inactive'
    WHEN NOT EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.id = p_tenant AND r.lifecycle_state <> 'closed') THEN 'tenant_closed'
    WHEN NOT EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = p_tenant AND r.staff_id = p_staff AND r.role = 'owner')
     AND public.account_recovery_single_clinic(p_tenant, p_account) THEN 'owner_recovers' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_target(uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Requests past their time are closed the next time anybody looks or acts; they are unusable from the minute they end.
CREATE FUNCTION public.platform_recovery_expire(p_account uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  UPDATE public.platform_recovery_requests SET state = 'expired', closed_at = clock_timestamp()
   WHERE state IN ('wanted','checked','open') AND expires_at <= clock_timestamp() AND (p_account IS NULL OR account_id = p_account)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_expire(uuid) FROM PUBLIC;--> statement-breakpoint
-- The person, and every Owner and Admin Pusat, in every clinic of the account.
CREATE FUNCTION public.platform_recovery_tell(p_request uuid, p_account uuid, p_type text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by)
  SELECT s.tenant_id, p_type, x.role, CASE WHEN x.role IS NULL THEN s.id END, NULL, 'account_recovery', p_request, NULL
    FROM public.memberships m JOIN public.staff s ON s.tenant_id = m.tenant_id AND s.membership_id = m.id
   CROSS JOIN (VALUES (NULL::text), ('owner'), ('admin_pusat')) x(role)
   WHERE m.account_id = p_account AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_tell(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- ── Console ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- The page: what is open, the last 50 closed ones, and whether two people can act at all. For a clinic also its Owners and the contact of the contract;
-- without a clinic, for a Pemilik Platform, the people of tim KlinikMu. Names only, never an e-mail address or the hash.
CREATE FUNCTION public.vendor_console_recovery_list(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_mine text[];
  v_account uuid;
  v_now timestamptz;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_recovery_list');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_mine := ARRAY(SELECT r.role FROM public.vendor_staff_roles r WHERE r.staff_id = g.staff_id);
  PERFORM public.platform_recovery_expire(NULL);
  SELECT v.account_id INTO v_account FROM public.vendor_staff v WHERE v.id = g.staff_id;
  v_now := clock_timestamp();
  v_res := jsonb_build_object('ok', true, 'me', g.staff_id,
    'approvers', (SELECT count(*) FROM public.vendor_staff v JOIN public.auth_user u ON u.id = v.account_id
                   WHERE v.state = 'active' AND u.two_factor_enabled AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = v.id AND r.role = 'platform_owner')),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', q.id, 'state', q.state, 'tenant_id', q.tenant_id, 'clinic', t.legal_name,
               'person', coalesce(s.display_name, p.display_name), 'owner', EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = q.tenant_id AND r.staff_id = q.staff_id AND r.role = 'owner'),
               'created_at', q.created_at, 'expires_at', q.expires_at, 'closed_at', q.closed_at, 'close_reason', q.close_reason,
               'wanted_by', w.display_name, 'wanted_note', q.wanted_note, 'asked_by', a.display_name, 'asked_at', q.asked_at, 'reached_by', q.reached_by, 'met_by', q.met_by,
               'note', q.identity_note, 'approved_by', b.display_name, 'approved_at', q.approved_at, 'reviewed_by', z.display_name, 'reviewed_at', q.reviewed_at,
               'mine', q.asked_by = g.staff_id, 'self', q.account_id = v_account,
               'contact', CASE WHEN c.tenant_id IS NOT NULL THEN jsonb_build_object('name', c.name, 'position', c.position, 'whatsapp', c.whatsapp, 'email', c.email,
                                 'changed_at', c.updated_at, 'recent', c.updated_at > v_now - interval '7 days') END) ORDER BY q.closed_at IS NOT NULL, q.created_at DESC)
      FROM (SELECT * FROM (SELECT x.*, row_number() OVER (PARTITION BY x.closed_at IS NULL ORDER BY x.created_at DESC) AS n FROM public.platform_recovery_requests x) y
             WHERE y.closed_at IS NULL OR y.n <= 50 OR y.state = 'used' AND y.reviewed_at IS NULL) q
      LEFT JOIN public.tenants t ON t.id = q.tenant_id
      LEFT JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
      LEFT JOIN public.staff w ON w.tenant_id = q.tenant_id AND w.id = q.wanted_by
      LEFT JOIN public.vendor_staff p ON p.id = q.vendor_staff_id
      LEFT JOIN public.vendor_staff a ON a.id = q.asked_by
      LEFT JOIN public.vendor_staff b ON b.id = q.approved_by
      LEFT JOIN public.vendor_staff z ON z.id = q.reviewed_by
      LEFT JOIN public.vendor_clinic_contacts c ON c.tenant_id = q.tenant_id AND q.closed_at IS NULL), '[]'::jsonb),
    'clinic', CASE WHEN p_tenant IS NOT NULL THEN (SELECT jsonb_build_object('id', r.id, 'name', t.legal_name, 'closed', r.lifecycle_state = 'closed',
        'contact', (SELECT jsonb_build_object('name', c.name, 'position', c.position, 'whatsapp', c.whatsapp, 'email', c.email, 'changed_at', c.updated_at,
                           'recent', c.updated_at > v_now - interval '7 days') FROM public.vendor_clinic_contacts c WHERE c.tenant_id = r.id),
        'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
                              FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                             WHERE s.tenant_id = r.id AND m.account_id <> v_account AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
                               AND EXISTS (SELECT 1 FROM public.staff_roles o WHERE o.tenant_id = r.id AND o.staff_id = s.id AND o.role = 'owner')), '[]'::jsonb))
        FROM public.tenants_registry r LEFT JOIN public.tenants t ON t.id = r.id WHERE r.id = p_tenant) END,
    'team', CASE WHEN 'platform_owner' = ANY (v_mine) THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'name', v.display_name) ORDER BY v.display_name, v.id)
                  FROM public.vendor_staff v WHERE v.state = 'active' AND v.id <> g.staff_id), '[]'::jsonb) END);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_recovery_list(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_recovery_list(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- Step 1. p_request: a request the clinic's Owner made (then the person is taken from it). Otherwise an Owner of p_tenant, or a member of the team
-- (Pemilik Platform only). p_name_ok: the asker compared the name on the identity card with the name in the contract.
CREATE FUNCTION public.vendor_console_recovery_ask(p_token text, p_ip text, p_request uuid, p_tenant uuid, p_staff uuid, p_vendor_staff uuid,
                                                   p_reached text, p_met text, p_name_ok boolean, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.platform_recovery_requests;
  v_roles text[] := ARRAY['platform_owner','onboarding','support'];
  v_tenant uuid := CASE WHEN p_vendor_staff IS NULL THEN coalesce((SELECT x.tenant_id FROM public.platform_recovery_requests x WHERE x.id = p_request), p_tenant) END;
  v_staff uuid := p_staff;
  v_vendor uuid := p_vendor_staff;
  v_account uuid;
  v_why text;
  v_res jsonb;
  v_id uuid;
BEGIN
  IF p_vendor_staff IS NOT NULL THEN
    v_roles := ARRAY['platform_owner'];
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
  ELSIF public.vendor_session_valid(p_token) AND EXISTS (SELECT 1 FROM public.tenants_registry WHERE id = v_tenant) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'recovery_ask', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.platform_recovery_expire(NULL);
  IF p_request IS NOT NULL THEN
    SELECT * INTO q FROM public.platform_recovery_requests x WHERE x.id = p_request AND p_vendor_staff IS NULL FOR UPDATE;
    v_staff := q.staff_id;
    v_account := q.account_id;
  ELSIF v_vendor IS NOT NULL THEN
    SELECT v.account_id INTO v_account FROM public.vendor_staff v WHERE v.id = v_vendor;
  ELSE -- from the clinic's record only an Owner; anybody else is asked for by the Owner
    SELECT m.account_id INTO v_account FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = v_tenant AND s.id = v_staff
       AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'owner');
  END IF;
  v_why := CASE
    WHEN v_account IS NULL THEN 'not_found'
    WHEN q.id IS NOT NULL AND q.state <> 'wanted' THEN 'recovery_moved'
    WHEN v_account = w.account_id THEN 'recovery_self'
    WHEN p_reached IS NULL OR p_reached NOT IN ('phone','whatsapp','email','in_person') OR p_met IS NULL OR p_met NOT IN ('video','in_person')
      OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 10 AND 300 THEN 'invalid_input'
    WHEN p_name_ok IS NOT TRUE THEN 'recovery_name'
    ELSE public.platform_recovery_target(v_tenant, v_staff, v_vendor, v_account) END;
  IF v_why IS NULL AND q.id IS NULL AND EXISTS (SELECT 1 FROM public.platform_recovery_requests x WHERE x.account_id = v_account AND x.state IN ('wanted','checked','open')) THEN
    v_why := 'recovery_open';
  END IF;
  IF v_why IS NULL AND q.id IS NOT NULL THEN
    v_id := q.id;
    UPDATE public.platform_recovery_requests SET state = 'checked', asked_by = w.staff_id, asked_as = w.role, asked_at = clock_timestamp(), reached_by = p_reached, met_by = p_met,
           identity_note = btrim(p_note), expires_at = clock_timestamp() + interval '24 hours' WHERE id = v_id;
  ELSIF v_why IS NULL THEN
    BEGIN
      INSERT INTO public.platform_recovery_requests (account_id, tenant_id, staff_id, vendor_staff_id, state, expires_at, asked_by, asked_as, asked_at, reached_by, met_by, identity_note)
      VALUES (v_account, v_tenant, CASE WHEN v_vendor IS NULL THEN v_staff END, v_vendor, 'checked', clock_timestamp() + interval '24 hours', w.staff_id, w.role, clock_timestamp(), p_reached, p_met, btrim(p_note))
      RETURNING id INTO v_id;
    EXCEPTION WHEN unique_violation THEN
      v_why := 'recovery_open';
    END;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'recovery_ask', v_tenant, v_id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END, v_why, p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true, 'id', v_id)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE WHEN v_why = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_why IN ('invalid_input','recovery_name') THEN 'ERR_INVALID_INPUT'
                            WHEN v_why = 'recovery_self' THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_recovery_ask(text, text, uuid, uuid, uuid, uuid, text, text, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_recovery_ask(text, text, uuid, uuid, uuid, uuid, text, text, boolean, text) TO clinic_vendor;--> statement-breakpoint

-- Step 2. Approving makes the link (the console made the token and passes its hash); refusing needs a reason and also closes a wish of the clinic that
-- nobody could confirm. Never the asker, never the person.
CREATE FUNCTION public.vendor_console_recovery_decide(p_token text, p_ip text, p_request uuid, p_approve boolean, p_token_hash text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.platform_recovery_requests;
  v_roles text[] := ARRAY['platform_owner'];
  v_tenant uuid := (SELECT x.tenant_id FROM public.platform_recovery_requests x WHERE x.id = p_request);
  v_why text;
  v_res jsonb;
  v_t uuid;
  v_now timestamptz;
BEGIN
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
    -- every clinic whose people are told, in one order
    FOR v_t IN SELECT DISTINCT m.tenant_id FROM public.memberships m JOIN public.platform_recovery_requests x ON x.account_id = m.account_id WHERE x.id = p_request ORDER BY 1 LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t::text, 0));
    END LOOP;
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'recovery_decide', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.platform_recovery_expire(NULL);
  SELECT * INTO q FROM public.platform_recovery_requests WHERE id = p_request FOR UPDATE;
  v_why := CASE
    WHEN q.id IS NULL THEN 'not_found'
    WHEN q.state = 'expired' THEN 'recovery_expired'
    WHEN q.state <> 'checked' AND NOT (q.state = 'wanted' AND p_approve IS FALSE) THEN 'recovery_moved'
    WHEN q.account_id = w.account_id THEN 'recovery_self'
    WHEN p_approve IS NULL OR p_approve AND (p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$')
      OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN 'invalid_input'
    WHEN NOT p_approve THEN NULL
    WHEN q.asked_by = w.staff_id THEN 'recovery_asker'
    WHEN NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = q.asked_as
                      WHERE v.id = q.asked_by AND v.state = 'active') THEN 'requester_inactive'
    ELSE public.platform_recovery_target(q.tenant_id, q.staff_id, q.vendor_staff_id, q.account_id) END;
  v_now := clock_timestamp();
  IF v_why IS NULL AND p_approve THEN
    UPDATE public.platform_recovery_requests SET state = 'open', approved_by = w.staff_id, approved_at = v_now, token_hash = p_token_hash,
           expires_at = v_now + interval '30 minutes' WHERE id = q.id;
    PERFORM public.platform_recovery_tell(q.id, q.account_id, 'platform_recovery_issued');
  ELSIF v_why IS NULL THEN
    UPDATE public.platform_recovery_requests SET state = 'rejected', closed_at = clock_timestamp(), close_reason = btrim(p_reason) WHERE id = q.id;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'recovery_decide', q.tenant_id, q.id, CASE WHEN v_why IS NULL THEN 'success' ELSE 'denied' END,
                            coalesce(v_why, CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END), p_ip);
  v_res := CASE WHEN v_why IS NULL THEN jsonb_build_object('ok', true, 'vendor', q.vendor_staff_id IS NOT NULL)
    ELSE jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE WHEN v_why = 'not_found' THEN 'ERR_NOT_FOUND' WHEN v_why = 'invalid_input' THEN 'ERR_INVALID_INPUT'
                            WHEN v_why IN ('recovery_self','recovery_asker') THEN 'ERR_FORBIDDEN' ELSE 'ERR_VERSION_CONFLICT' END) END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_recovery_decide(text, text, uuid, boolean, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_recovery_decide(text, text, uuid, boolean, text, text) TO clinic_vendor;--> statement-breakpoint

-- Withdrawn by the asker or a Pemilik Platform; a made link dies with it. And the review after use (IAM-15) by a Pemilik Platform who is not the person.
CREATE FUNCTION public.vendor_console_recovery_close(p_token text, p_ip text, p_request uuid, p_review boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  q public.platform_recovery_requests;
  v_roles text[] := CASE WHEN p_review THEN ARRAY['platform_owner'] ELSE ARRAY['platform_owner','onboarding','support'] END;
  v_action text := CASE WHEN p_review THEN 'recovery_review' ELSE 'recovery_cancel' END;
  v_tenant uuid := (SELECT x.tenant_id FROM public.platform_recovery_requests x WHERE x.id = p_request);
  v_ok boolean;
  v_res jsonb;
BEGIN
  IF v_tenant IS NOT NULL AND public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, v_action, v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  PERFORM public.platform_recovery_expire(NULL);
  SELECT * INTO q FROM public.platform_recovery_requests WHERE id = p_request FOR UPDATE;
  v_ok := q.id IS NOT NULL AND CASE WHEN p_review THEN q.state = 'used' AND q.reviewed_by IS NULL AND q.account_id <> w.account_id
                                    ELSE q.state IN ('checked','open') AND (q.asked_by = w.staff_id OR w.role = 'platform_owner') END;
  IF v_ok AND p_review THEN
    UPDATE public.platform_recovery_requests SET reviewed_by = w.staff_id, reviewed_at = clock_timestamp() WHERE id = q.id;
  ELSIF v_ok THEN
    UPDATE public.platform_recovery_requests SET state = 'cancelled', closed_at = clock_timestamp() WHERE id = q.id;
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, v_action, q.tenant_id, q.id, CASE WHEN v_ok THEN 'success' ELSE 'denied' END, CASE WHEN NOT v_ok THEN 'recovery_moved' END, p_ip);
  v_res := CASE WHEN v_ok THEN jsonb_build_object('ok', true) ELSE jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'recovery_moved') END;
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_recovery_close(text, text, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_recovery_close(text, text, uuid, boolean) TO clinic_vendor;--> statement-breakpoint

-- ── The clinic's Owner: "Minta Bantuan KlinikMu" on the staff detail ────────────────────────────────────────────────────────────────
-- Only for a person the Owner may not recover himself (0181). It opens nothing: KlinikMu checks the person before anybody approves.
CREATE FUNCTION public.account_recovery_help_ask(p_staff uuid, p_note text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_account uuid;
  v_actor uuid;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner asks KlinikMu for a recovery' USING ERRCODE = '42501';
  END IF;
  IF p_staff IS NULL OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 10 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid recovery request' USING ERRCODE = '22023';
  END IF;
  SELECT m.account_id INTO v_account FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id WHERE s.tenant_id = a.tenant_id AND s.id = p_staff;
  SELECT m.account_id INTO v_actor FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id;
  IF v_account = v_actor THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: nobody recovers their own account' USING ERRCODE = '42501';
  END IF;
  IF v_account IS NULL OR public.platform_recovery_target(a.tenant_id, p_staff, NULL, v_account) IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: no such person to ask for' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.platform_recovery_expire(v_account);
  BEGIN
    INSERT INTO public.platform_recovery_requests (account_id, tenant_id, staff_id, state, expires_at, wanted_by, wanted_note)
    VALUES (v_account, a.tenant_id, p_staff, 'wanted', clock_timestamp() + interval '24 hours', a.staff_id, btrim(p_note)) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: an open recovery request exists for this account' USING ERRCODE = '55000';
  END;
  PERFORM public.audit_append('settings_change', 'account_recovery', v_id, 'success', 'platform_recovery_wanted');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_help_ask(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_help_ask(uuid, text) TO clinic_app;--> statement-breakpoint
-- What the Owner sees on the staff detail: who recovers this person ('owner' or 'platform'), and this clinic's own open request.
CREATE FUNCTION public.account_recovery_help_state(p_staff uuid) RETURNS TABLE (by_platform boolean, state text, expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_tenant uuid := public.app_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.app_role_in(ARRAY['owner']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner reads a recovery request' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT public.platform_recovery_target(v_tenant, s.id, NULL, m.account_id) IS NULL, q.state, q.expires_at
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
      LEFT JOIN public.platform_recovery_requests q ON q.tenant_id = v_tenant AND q.staff_id = s.id AND q.state IN ('wanted','checked','open') AND q.expires_at > clock_timestamp()
     WHERE s.tenant_id = v_tenant AND s.id = p_staff;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_help_state(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_help_state(uuid) TO clinic_app;--> statement-breakpoint

-- ── The link ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.platform_recovery_find(p_token_hash text, p_vendor boolean) RETURNS TABLE (account_id uuid, display_name text, clinic text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT q.account_id, coalesce(s.display_name, v.display_name), t.legal_name, u.email
    FROM public.platform_recovery_requests q
    JOIN public.auth_user u ON u.id = q.account_id
    LEFT JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
    LEFT JOIN public.tenants t ON t.id = q.tenant_id
    LEFT JOIN public.vendor_staff v ON v.id = q.vendor_staff_id
   WHERE q.token_hash = p_token_hash AND q.state = 'open' AND q.expires_at > clock_timestamp() AND (q.vendor_staff_id IS NOT NULL) = p_vendor
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_find(text, boolean) FROM PUBLIC;--> statement-breakpoint
-- True commits the reset that the app holds open (recoverAccount), false rolls it back. Every rule again, on the wall clock, after the locks.
CREATE FUNCTION public.platform_recovery_take(p_token_hash text, p_account uuid, p_vendor boolean) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  q public.platform_recovery_requests;
  m record;
BEGIN
  IF p_account IS NULL OR NOT EXISTS (SELECT 1 FROM public.platform_recovery_requests x WHERE x.token_hash = p_token_hash AND x.account_id = p_account) THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_staff', 0));
  FOR m IN SELECT DISTINCT x.tenant_id FROM public.memberships x WHERE x.account_id = p_account ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || m.tenant_id::text, 0));
  END LOOP;
  SELECT * INTO q FROM public.platform_recovery_requests x WHERE x.token_hash = p_token_hash FOR UPDATE;
  IF q.state <> 'open' OR q.expires_at <= clock_timestamp() OR (q.vendor_staff_id IS NOT NULL) <> p_vendor
     OR NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = q.asked_as WHERE v.id = q.asked_by AND v.state = 'active')
     OR NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = 'platform_owner' WHERE v.id = q.approved_by AND v.state = 'active')
     OR public.platform_recovery_target(q.tenant_id, q.staff_id, q.vendor_staff_id, q.account_id) IS NOT NULL THEN
    RETURN false;
  END IF;
  UPDATE public.platform_recovery_requests SET state = 'used', closed_at = clock_timestamp() WHERE id = q.id;
  PERFORM public.vendor_log(q.vendor_staff_id, CASE WHEN q.vendor_staff_id IS NOT NULL THEN q.account_id END, NULL, 'recovery_use', q.tenant_id, q.id, 'success', NULL, NULL, NULL,
                            CASE WHEN q.vendor_staff_id IS NULL THEN 'account_recovery' END);
  -- In each clinic as the person, in a role he can act in. A member without one cannot act there; the notices below still go out.
  FOR m IN SELECT s.tenant_id, s.id AS staff_id, x.role FROM public.memberships b JOIN public.staff s ON s.tenant_id = b.tenant_id AND s.membership_id = b.id
            CROSS JOIN LATERAL (SELECT r.role FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id
                                  AND (r.role IN ('owner','admin_pusat','finance','central_cs','marketing','purchasing','auditor')
                                       OR EXISTS (SELECT 1 FROM public.staff_branches z WHERE z.tenant_id = r.tenant_id AND z.staff_role_id = r.id)) ORDER BY r.role <> 'owner', r.role LIMIT 1) x
            WHERE b.account_id = q.account_id AND b.effective_from <= clock_timestamp() AND (b.effective_to IS NULL OR b.effective_to > clock_timestamp()) ORDER BY 1 LOOP
    PERFORM public.account_recovery_audit(m.tenant_id, m.staff_id, m.role, q.id, 'platform_recovery_used');
  END LOOP;
  PERFORM public.platform_recovery_tell(q.id, q.account_id, 'platform_recovery_used');
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_take(text, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.platform_recovery_lookup_app(p_token_hash text) RETURNS TABLE (account_id uuid, display_name text, clinic text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.platform_recovery_find(p_token_hash, false);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_lookup_app(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_recovery_lookup_app(text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.platform_recovery_use_app(p_token_hash text, p_account uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  RETURN public.platform_recovery_take(p_token_hash, p_account, false);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_use_app(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_recovery_use_app(text, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.platform_recovery_lookup_vendor(p_token_hash text) RETURNS TABLE (account_id uuid, display_name text, clinic text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.platform_recovery_find(p_token_hash, true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_lookup_vendor(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_recovery_lookup_vendor(text) TO clinic_vendor;--> statement-breakpoint
CREATE FUNCTION public.platform_recovery_use_vendor(p_token_hash text, p_account uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  RETURN public.platform_recovery_take(p_token_hash, p_account, true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.platform_recovery_use_vendor(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.platform_recovery_use_vendor(text, uuid) TO clinic_vendor;--> statement-breakpoint

-- vendor_home_queue: 0401 body, plus the last SELECT.
CREATE OR REPLACE FUNCTION public.vendor_home_queue(p_staff uuid, p_roles text[], p_now timestamptz)
RETURNS TABLE (kind text, object_id uuid, tenant_id uuid, since timestamptz, due date, n integer, detail text, waits boolean)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH me AS (SELECT 'platform_owner' = ANY (p_roles) AS po, 'onboarding' = ANY (p_roles) AS onb, 'vendor_finance' = ANY (p_roles) AS fin,
                     (p_now AT TIME ZONE 'Asia/Jakarta')::date AS today)
  SELECT 'lifecycle'::text, q.id, q.tenant_id, q.requested_at, NULL::date, 1, q.kind::text, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_requests z WHERE z.tenant_id = q.tenant_id AND z.requested_at > q.requested_at
                        AND z.kind IN ('suspension','reactivation','exit','closure') AND z.state IN ('pending','approved'))
  UNION ALL
  SELECT 'owner_invite', i.id, i.tenant_id, i.requested_at, NULL, 1, NULL, i.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_owner_invitations i WHERE i.state = 'pending' AND (me.po OR me.onb AND i.requested_by = p_staff)
  UNION ALL -- the last invitation ran out and the clinic still has no Owner
  SELECT 'owner_invite_expired', i.id, i.tenant_id, i.expires_at, NULL, 1, NULL, false
    FROM me, public.tenants_registry r
    CROSS JOIN LATERAL (SELECT x.* FROM public.tenant_owner_invitations x WHERE x.tenant_id = r.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) i
   WHERE (me.po OR me.onb) AND r.lifecycle_state IN ('provisioning','onboarding') AND i.state IN ('issued','expired') AND i.expires_at <= p_now
     AND NOT public.tenant_has_role(r.id, 'owner')
  UNION ALL
  SELECT 'billing_request', q.id, q.tenant_id, q.requested_at, NULL, 1, q.kind, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('server_fee_change','invoice_waiver') AND (me.po OR me.fin AND q.requested_by = p_staff)
  UNION ALL
  SELECT 'billing_value', d.id, NULL, d.requested_at, NULL, 1, d.kind, d.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_billing_decisions d WHERE d.state = 'pending' AND (me.po OR me.fin AND d.requested_by = p_staff)
  UNION ALL
  SELECT 'transfer', b.id, b.tenant_id, b.recorded_at, NULL, 1, NULL, b.recorded_by = p_staff OR NOT me.po
    FROM me, public.vendor_bank_transfers b WHERE b.state = 'recorded' AND (me.po OR me.fin AND b.recorded_by = p_staff)
  UNION ALL
  SELECT 'slip', b.id, b.tenant_id, b.submitted_at, NULL, 1, NULL, false
    FROM me, public.vendor_withholding_slips b WHERE b.state = 'submitted' AND me.fin
  UNION ALL -- a clinic that works and has never had a bill: a person issues the first one
  SELECT 'first_bill', NULL, r.id, (SELECT min(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live'), NULL, 1, NULL, false
    FROM me, public.tenants_registry r
   WHERE (me.fin OR me.po) AND r.lifecycle_state IN ('live','suspended')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = r.id)
     AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(r.id, p_now))
  UNION ALL
  SELECT 'bill_overdue', NULL, v.tenant_id, NULL, min(v.due_date), count(*)::int, NULL, false
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today GROUP BY v.tenant_id
  UNION ALL
  SELECT 'demo_new', NULL, NULL, min(a.created_at), NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a WHERE (me.po OR me.onb) AND a.state = 'baru' AND a.cleared_at IS NULL HAVING count(*) > 0
  UNION ALL -- the applicant is told at least 3 x 24 hours before the data is cleared; a week is left for it (0334)
  SELECT 'demo_tell', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a
   WHERE (me.po OR me.onb) AND a.state <> 'jadi_tenant' AND a.cleared_at IS NULL AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at)
     AND a.state_changed_at <= p_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', me.today), 12)) + interval '7 days'
  HAVING count(*) > 0
  UNION ALL -- clinics with an alert, as one matter; lazy: reads every clinic for each page of the console, keep the tone on the clinic past a few hundred
  SELECT 'trouble', NULL, NULL, min(p_now - make_interval(secs => x.oldest)), NULL, count(*)::int, NULL, false
    FROM (SELECT (SELECT max((e.j ->> 'oldest_seconds')::numeric)::double precision FROM jsonb_array_elements(y.j) AS e(j) WHERE e.j ->> 'tone' = 'alert') AS oldest
            FROM (SELECT public.vendor_tenant_health_reasons(r.id, p_now) AS j FROM public.tenants_registry r
                   WHERE r.lifecycle_state <> 'closed' AND p_roles && ARRAY['platform_owner','support']) y
           WHERE y.j @> '[{"tone":"alert"}]') x
  HAVING count(*) > 0
  UNION ALL -- 7 days without a change is our own limit (VENDOR-PLAN 5)
  SELECT 'prep_still', NULL, NULL, min(x.at), NULL, count(*)::int, NULL, false
    FROM me, (SELECT (public.vendor_clinic_stage(r.id, p_now) ->> 'changed_at')::timestamptz AS at
                FROM public.tenants_registry r WHERE r.lifecycle_state IN ('provisioning','onboarding')) x
   WHERE (me.po OR me.onb) AND x.at < p_now - interval '7 days' HAVING count(*) > 0
  UNION ALL
  SELECT 'support', s.id, s.tenant_id, s.requested_at, NULL, 1, NULL, true
    FROM public.support_sessions s WHERE s.state = 'pending_approval' AND s.opened_by = p_staff
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po AND b.code <> 'vendor_staff_maker_checker' HAVING count(*) > 0
  UNION ALL -- two people are needed for every approval
  SELECT 'approvers', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me, (SELECT count(*)::int AS n FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id
               WHERE s.state = 'active' AND u.two_factor_enabled
                 AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = s.id AND r.role = 'platform_owner')) x
   WHERE me.po AND x.n < 2
  UNION ALL -- an incident that is not over, and any notice whose planned end has passed while clinics still read it
  SELECT 'notice', p.id, NULL, coalesce(CASE WHEN p.ends_at < p_now THEN p.ends_at END, p.published_at), NULL, 1, CASE WHEN p.ends_at < p_now THEN 'late' ELSE p.kind END, false
    FROM me, public.platform_notices p
   WHERE (me.po OR 'support' = ANY (p_roles)) AND p.published_at IS NOT NULL AND p.closed_at IS NULL AND (p.kind = 'incident' OR p.ends_at < p_now)
  UNION ALL -- a notice to every clinic is published by a Pemilik Platform
  SELECT 'notice_draft', p.id, NULL, p.created_at, NULL, 1, NULL, false
    FROM me, public.platform_notices p WHERE me.po AND p.state = 'draft' AND p.audience = 'all'
  UNION ALL -- every 90 days (0400); nobody reviews himself
  SELECT 'access_review', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.vendor_staff v WHERE me.po AND v.id <> p_staff AND public.vendor_access_review_due(v.id) HAVING count(*) > 0
  UNION ALL -- 0415: account recovery through KlinikMu
  SELECT CASE q.state WHEN 'wanted' THEN 'recovery_wanted' WHEN 'used' THEN 'recovery_used' ELSE 'recovery' END, q.id, q.tenant_id,
         coalesce(CASE WHEN q.state = 'used' THEN q.closed_at END, q.asked_at, q.created_at), NULL, 1, NULL, q.state = 'checked' AND (NOT me.po OR q.asked_by = p_staff)
    FROM me, public.platform_recovery_requests q
   WHERE (q.state = 'wanted' AND q.expires_at > p_now AND (me.po OR me.onb OR 'support' = ANY (p_roles))
      OR q.state = 'checked' AND q.expires_at > p_now AND (me.po OR q.asked_by = p_staff)
      OR q.state = 'used' AND q.reviewed_at IS NULL AND me.po)
     AND q.account_id <> (SELECT v.account_id FROM public.vendor_staff v WHERE v.id = p_staff);
END
$$;
