-- 0554 (AU-growth-vendor-2): the company name of a clinic. It is printed on every receipt, letter and bill, so it is right from the start and can be
-- corrected later.
--   clinic_legal_name, _ok          one way of writing it (spaces, 'PT.' and 'pt' become 'PT') and one rule, the rule of KlinikMu's own profile (0146).
--   tenant_name_changes             the history: old name, new name, why, who asked, who approved. Never changed after the decision, never deleted.
--   vendor_console_clinic_name_*    Onboarding or a Pemilik Platform changes it alone until the clinic's first KlinikMu bill; from then on another Pemilik
--                                   Platform approves.
--   tenant_bill_names               a bill keeps the name it was issued to.
-- Names that stand today are not touched.
CREATE FUNCTION public.clinic_legal_name(p_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN f.word IS NULL THEN x.n ELSE f.word || regexp_replace(x.n, '^\S+', '') END
    FROM (SELECT btrim(regexp_replace(coalesce(p_name, ''), '[ \t\r\n]+', ' ', 'g')) AS n) x
    LEFT JOIN unnest(ARRAY['PT','CV','Koperasi','Yayasan','Perum','Persero']) f(word) ON lower(rtrim(split_part(x.n, ' ', 1), '.')) = lower(f.word)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_legal_name(text) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.clinic_legal_name_ok(p_name text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_name ~ '^(PT|CV|Koperasi|Yayasan|Perum|Persero) [[:alnum:]][[:alnum:] .,&''()-]{1,119}$'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinic_legal_name_ok(text) FROM PUBLIC;--> statement-breakpoint

CREATE TABLE public.tenant_name_changes (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.tenants_registry(id) ON DELETE restrict,
  old_name text NOT NULL,
  new_name text NOT NULL,
  reason text NOT NULL,
  state text DEFAULT 'pending' NOT NULL,
  requested_by uuid NOT NULL REFERENCES public.vendor_staff(id) ON DELETE restrict,
  requested_as text NOT NULL,
  requested_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  decided_by uuid REFERENCES public.vendor_staff(id) ON DELETE restrict,
  decided_at timestamptz,
  decision_reason text,
  CONSTRAINT tenant_name_changes_state_check CHECK (state IN ('pending','applied','rejected','cancelled') AND (state = 'pending') = (decided_at IS NULL)),
  CONSTRAINT tenant_name_changes_two_people_check CHECK (decided_by IS DISTINCT FROM requested_by AND (state <> 'rejected' OR decided_by IS NOT NULL)),
  CONSTRAINT tenant_name_changes_text_check CHECK (new_name <> old_name AND length(reason) BETWEEN 10 AND 500 AND requested_as IN ('onboarding','platform_owner')
    AND (decision_reason IS NULL OR length(decision_reason) BETWEEN 3 AND 500) AND (state <> 'rejected' OR decision_reason IS NOT NULL))
);--> statement-breakpoint
CREATE UNIQUE INDEX tenant_name_changes_pending_key ON public.tenant_name_changes USING btree (tenant_id) WHERE state = 'pending';--> statement-breakpoint
CREATE INDEX tenant_name_changes_tenant_idx ON public.tenant_name_changes USING btree (tenant_id, requested_at);--> statement-breakpoint
ALTER TABLE public.tenant_name_changes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.tenant_name_changes FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.tenant_name_changes', 'platform', 'vendor', '{}', 'vendor_console_clinic_name_change / _decide / _cancel (onboarding, platform_owner; append-only)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.tenant_name_changes', 'never');--> statement-breakpoint
CREATE FUNCTION public.tenant_name_changes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.state <> 'pending'
     OR (NEW.id, NEW.tenant_id, NEW.old_name, NEW.new_name, NEW.reason, NEW.requested_by, NEW.requested_as, NEW.requested_at)
        IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.old_name, OLD.new_name, OLD.reason, OLD.requested_by, OLD.requested_as, OLD.requested_at) THEN
    RAISE EXCEPTION 'the history of a clinic name is only added to' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenant_name_changes_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER tenant_name_changes_guard BEFORE UPDATE OR DELETE ON public.tenant_name_changes FOR EACH ROW EXECUTE FUNCTION public.tenant_name_changes_guard();--> statement-breakpoint
ALTER TABLE public.tenant_name_changes ENABLE ALWAYS TRIGGER tenant_name_changes_guard;--> statement-breakpoint
CREATE TRIGGER tenant_name_changes_no_truncate BEFORE TRUNCATE ON public.tenant_name_changes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.tenant_name_changes ENABLE ALWAYS TRIGGER tenant_name_changes_no_truncate;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('clinic_renamed', 'Nama badan usaha klinik sudah diubah oleh KlinikMu', '{owner}', '{tenant}', false);--> statement-breakpoint

-- The change itself: the clinic's row, and a word to its Owner. Run by the two commands below only.
CREATE FUNCTION public.tenant_name_apply(p_tenant uuid, p_name text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.tenants SET legal_name = p_name WHERE id = p_tenant;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (p_tenant, 'clinic_renamed', 'owner', NULL, 'tenant', p_tenant);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenant_name_apply(uuid, text) FROM PUBLIC;--> statement-breakpoint

-- `p_seen`: the name on the page, so that a change made meanwhile is never overwritten unread.
CREATE FUNCTION public.vendor_console_clinic_name_change(p_token text, p_ip text, p_tenant uuid, p_seen text, p_name text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  c public.tenant_name_changes;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
  v_name text := public.clinic_legal_name(p_name);
  v_reason text := btrim(coalesce(p_reason, ''), E' \t\r\n');
  v_old text;
  v_billed boolean;
  v_why text;
  v_id uuid;
  v_res jsonb;
BEGIN
  -- The clinic's row first, before anything here can log: two changes, and the check for a first bill, come one after the other.
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_name:' || coalesce(p_tenant::text, ''), 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_name_change', p_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT t.legal_name INTO v_old FROM public.tenants t WHERE t.id = p_tenant;
  v_billed := EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = p_tenant);
  -- The last word on this name: a second press finds its own.
  SELECT * INTO c FROM public.tenant_name_changes x WHERE x.tenant_id = p_tenant AND x.state IN ('pending','applied') ORDER BY x.requested_at DESC, x.id DESC LIMIT 1;
  IF c.new_name = v_name AND c.old_name = p_seen AND c.reason = v_reason AND c.requested_by = w.staff_id AND (c.state = 'pending' OR v_old = v_name) THEN
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', true, 'id', c.id, 'state', c.state);
  END IF;
  v_why := CASE
    WHEN v_old IS NULL THEN 'not_found'
    WHEN (SELECT g.lifecycle_state FROM public.tenants_registry g WHERE g.id = p_tenant) = 'closed' THEN 'tenant_closed'
    WHEN NOT public.clinic_legal_name_ok(v_name) THEN 'invalid_legal_name'
    WHEN length(v_reason) NOT BETWEEN 10 AND 500 THEN 'invalid_input'
    WHEN c.state = 'pending' THEN 'already_pending'
    WHEN v_old IS DISTINCT FROM p_seen THEN 'name_moved'
    WHEN v_old = v_name THEN 'same_name' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_name_change', CASE WHEN v_old IS NOT NULL THEN p_tenant END, NULL, 'denied', v_why, p_ip);
    v_res := jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE WHEN v_why = 'not_found' THEN 'ERR_NOT_FOUND'
      WHEN v_why IN ('invalid_legal_name','invalid_input','same_name') THEN 'ERR_INVALID_INPUT' ELSE 'ERR_VERSION_CONFLICT' END);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  INSERT INTO public.tenant_name_changes (tenant_id, old_name, new_name, reason, requested_by, requested_as, state, decided_at)
  VALUES (p_tenant, v_old, v_name, v_reason, w.staff_id, w.role, CASE WHEN v_billed THEN 'pending' ELSE 'applied' END, CASE WHEN NOT v_billed THEN clock_timestamp() END) RETURNING id INTO v_id;
  IF NOT v_billed THEN
    PERFORM public.tenant_name_apply(p_tenant, v_name);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_name_change', p_tenant, v_id, 'success', CASE WHEN v_billed THEN 'requested' ELSE 'applied' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'state', CASE WHEN v_billed THEN 'pending' ELSE 'applied' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_name_change(text, text, uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_name_change(text, text, uuid, text, text, text) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_clinic_name_decide(p_token text, p_ip text, p_change uuid, p_approve boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  c public.tenant_name_changes;
  v_roles text[] := ARRAY['platform_owner'];
  v_tenant uuid := (SELECT x.tenant_id FROM public.tenant_name_changes x WHERE x.id = p_change);
  v_why text;
  v_res jsonb;
BEGIN
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_name:' || coalesce(v_tenant::text, ''), 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_name_decide', v_tenant);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO c FROM public.tenant_name_changes WHERE id = p_change FOR UPDATE;
  v_why := CASE
    WHEN c.id IS NULL THEN 'not_found'
    WHEN c.requested_by = w.staff_id THEN 'approver_is_requester'
    WHEN c.state <> 'pending' THEN 'already_decided'
    WHEN p_approve IS NULL OR NOT p_approve AND length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 AND btrim(coalesce(p_reason, '')) <> '' THEN 'invalid_input'
    WHEN p_approve AND (SELECT g.lifecycle_state FROM public.tenants_registry g WHERE g.id = c.tenant_id) = 'closed' THEN 'tenant_closed'
    WHEN p_approve AND (SELECT t.legal_name FROM public.tenants t WHERE t.id = c.tenant_id) IS DISTINCT FROM c.old_name THEN 'name_moved'
    WHEN p_approve AND NOT EXISTS (SELECT 1 FROM public.vendor_staff v JOIN public.vendor_staff_roles r ON r.staff_id = v.id AND r.role = c.requested_as
                                    WHERE v.id = c.requested_by AND v.state = 'active') THEN 'requester_inactive' END;
  IF v_why IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_name_decide', c.tenant_id, c.id, 'denied', v_why, p_ip);
    v_res := jsonb_build_object('ok', false, 'reason', v_why, 'code', CASE v_why WHEN 'not_found' THEN 'ERR_NOT_FOUND' WHEN 'invalid_input' THEN 'ERR_INVALID_INPUT'
                                 WHEN 'approver_is_requester' THEN 'ERR_APPROVER_IS_REQUESTER' ELSE 'ERR_VERSION_CONFLICT' END);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN v_res;
  END IF;
  UPDATE public.tenant_name_changes SET state = CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END, decided_by = w.staff_id, decided_at = clock_timestamp(),
         decision_reason = NULLIF(btrim(coalesce(p_reason, '')), '') WHERE id = c.id;
  IF p_approve THEN
    PERFORM public.tenant_name_apply(c.tenant_id, c.new_name);
  END IF;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_name_decide', c.tenant_id, c.id, 'success', CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'state', CASE WHEN p_approve THEN 'applied' ELSE 'rejected' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_name_decide(text, text, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_name_decide(text, text, uuid, boolean, text) TO clinic_vendor;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_clinic_name_cancel(p_token text, p_ip text, p_change uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w record;
  c public.tenant_name_changes;
  v_roles text[] := ARRAY['onboarding','platform_owner'];
BEGIN
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, v_roles, 'clinic_name_cancel', (SELECT x.tenant_id FROM public.tenant_name_changes x WHERE x.id = p_change));
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  SELECT * INTO c FROM public.tenant_name_changes WHERE id = p_change FOR UPDATE;
  IF c.id IS NULL OR c.requested_by <> w.staff_id OR c.state <> 'pending' THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_name_cancel', c.tenant_id, c.id, 'denied', 'not_found', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_NOT_FOUND', 'reason', 'not_found');
  END IF;
  UPDATE public.tenant_name_changes SET state = 'cancelled', decided_at = clock_timestamp() WHERE id = c.id;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'clinic_name_cancel', c.tenant_id, c.id, 'success', NULL, p_ip);
  PERFORM public.vendor_authority_recheck(p_token, p_ip, v_roles, interval '10 minutes');
  RETURN jsonb_build_object('ok', true);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_name_cancel(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_name_cancel(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- The bills issued to another name than today's, by bill: the old name of the first change that came after it.
CREATE FUNCTION public.tenant_bill_names(p_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_object_agg(v.id, c.old_name), '{}'::jsonb)
    FROM public.vendor_invoices v
    JOIN public.tenants t ON t.id = v.tenant_id
   CROSS JOIN LATERAL (SELECT x.old_name FROM public.tenant_name_changes x WHERE x.tenant_id = v.tenant_id AND x.state = 'applied' AND x.decided_at > v.created_at
                        ORDER BY x.decided_at, x.id LIMIT 1) c
   WHERE v.tenant_id = p_tenant AND c.old_name <> t.legal_name
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenant_bill_names(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.vendor_console_clinic_names(p_token text, p_ip text, p_tenant uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_res jsonb;
BEGIN
  SELECT * INTO g FROM public.vendor_console_guard(p_token, p_ip, 'console_clinic_names');
  IF g.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', g.refusal);
  END IF;
  v_res := jsonb_build_object('ok', true, 'billed', EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = p_tenant), 'bills', public.tenant_bill_names(p_tenant),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'old_name', c.old_name, 'new_name', c.new_name, 'reason', c.reason, 'state', c.state, 'mine', c.requested_by = g.staff_id,
        'requested_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = c.requested_by), 'requested_at', c.requested_at,
        'decided_by', (SELECT s.display_name FROM public.vendor_staff s WHERE s.id = c.decided_by), 'decided_at', c.decided_at, 'decision_reason', c.decision_reason)
        ORDER BY c.requested_at DESC, c.id DESC) FROM public.tenant_name_changes c WHERE c.tenant_id = p_tenant), '[]'::jsonb));
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['platform_owner','onboarding','support','vendor_finance','vendor_auditor'], interval '12 hours');
  RETURN v_res;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_console_clinic_names(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.vendor_console_clinic_names(text, text, uuid) TO clinic_vendor;--> statement-breakpoint

-- The clinic's own side of the same: for the roles that read Tagihan Server.
CREATE FUNCTION public.server_bill_names() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','finance','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the server-fee invoices' USING ERRCODE = '42501';
  END IF;
  RETURN public.tenant_bill_names(a.tenant_id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.server_bill_names() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.server_bill_names() TO clinic_app;--> statement-breakpoint

-- Creation (0439) with the name's rule and its own refusal.
CREATE OR REPLACE FUNCTION public.vendor_console_tenant_create(p_token text, p_ip text, p_legal_name text, p_sak text, p_branch_code text, p_branch_name text, p_timezone text, p_owner_name text, p_owner_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  w record;
  v_tenant uuid;
  v_branch uuid;
  v_invite uuid;
  v_email text := lower(btrim(coalesce(p_owner_email, '')));
  v_same boolean;
  v_legal text := public.clinic_legal_name(p_legal_name);
  v_branch_name text := btrim(coalesce(p_branch_name, ''), E' \t\r\n');
  v_owner text := btrim(coalesce(p_owner_name, ''), E' \t\r\n');
  c_bad CONSTANT text := '[\u0001-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'; -- as site_demo_application_submit; a line end pasted after a name falls away
  v_name text := lower(public.clinic_legal_name(p_legal_name));
BEGIN
  -- One clinic per contract: two requests with the same name and Owner wait for each other. Before the audit lock of vendor_log.
  IF public.vendor_session_valid(p_token) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('tenant_create:' || v_name || ':' || v_email, 0));
  END IF;
  SELECT * INTO w FROM public.vendor_console_writer(p_token, p_ip, ARRAY['onboarding','platform_owner'], 'tenant_create', NULL);
  IF w.refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_FORBIDDEN', 'reason', w.refusal);
  END IF;
  -- The same rule as KlinikMu's own profile: this name is printed on every receipt and bill (0554).
  IF NOT public.clinic_legal_name_ok(v_legal) THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', NULL, NULL, 'denied', 'invalid_legal_name', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT', 'reason', 'invalid_legal_name');
  END IF;
  IF p_sak IS NULL OR p_sak NOT IN ('emkm','ep')
     OR p_branch_code IS NULL OR p_branch_code !~ '^[A-Z0-9]{2,8}$'
     OR length(v_branch_name) NOT BETWEEN 2 AND 120
     OR p_timezone IS NULL OR p_timezone NOT IN ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')
     OR length(v_owner) NOT BETWEEN 2 AND 120
     OR length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$'
     OR v_email !~ '^[\u0021-\u007E]+$'  OR v_branch_name ~ c_bad OR v_owner ~ c_bad THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', NULL, NULL, 'denied', 'invalid_input', p_ip);
    -- HYG-008b: authority re-read after the last wait, before this exit.
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_INVALID_INPUT');
  END IF;
  -- The answer of the first request was lost, or the button was pressed twice: the clinic is there, so it is given back and no second
  -- one is made. Only while it is still being prepared; a cancelled invitation does not count, an expired one does (the clinic's page
  -- offers a new one). Sent again with something changed it is refused, so that a corrected value is never dropped without a word.
  SELECT t.id, b.id, i.id, (b.code = p_branch_code AND b.name = v_branch_name AND b.timezone = p_timezone AND t.sak_framework = p_sak AND i.display_name = v_owner)
    INTO v_tenant, v_branch, v_invite, v_same
    FROM public.tenant_owner_invitations i
    JOIN public.tenants_registry g ON g.id = i.tenant_id AND g.lifecycle_state = 'provisioning'
    JOIN public.tenants t ON t.id = i.tenant_id
    JOIN LATERAL (SELECT x.id, x.code, x.name, x.timezone FROM public.branches x WHERE x.tenant_id = t.id ORDER BY x.created_at, x.id LIMIT 1) b ON true
   WHERE i.email = v_email AND i.state IN ('pending','issued','accepted','expired') AND lower(btrim(regexp_replace(t.legal_name, '\s+', ' ', 'g'))) = v_name
   ORDER BY i.requested_at LIMIT 1;
  IF v_tenant IS NOT NULL THEN
    PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', v_tenant, v_tenant, 'denied', 'already_created', p_ip);
    PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
    IF NOT v_same THEN
      RETURN jsonb_build_object('ok', false, 'code', 'ERR_VERSION_CONFLICT', 'reason', 'clinic_already_created');
    END IF;
    RETURN jsonb_build_object('ok', true, 'tenant_id', v_tenant, 'branch_id', v_branch, 'invitation_id', v_invite, 'existing', true);
  END IF;
  INSERT INTO public.tenants_registry (lifecycle_state) VALUES ('provisioning') RETURNING id INTO v_tenant;
  INSERT INTO public.tenants (id, legal_name, sak_framework) VALUES (v_tenant, v_legal, p_sak);
  INSERT INTO public.branches (tenant_id, code, name, timezone) VALUES (v_tenant, p_branch_code, v_branch_name, p_timezone)
    RETURNING id INTO v_branch;
  INSERT INTO public.tenant_owner_invitations (tenant_id, email, display_name, requested_by)
  VALUES (v_tenant, v_email, v_owner, w.staff_id) RETURNING id INTO v_invite;
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'tenant_create', v_tenant, v_tenant, 'success', NULL, p_ip);
  PERFORM public.vendor_log(w.staff_id, w.account_id, w.role, 'owner_invite_request', v_tenant, v_invite, 'success', NULL, p_ip);
  -- HYG-008b: authority re-read after the last wait, before this exit.
  PERFORM public.vendor_authority_recheck(p_token, p_ip, ARRAY['onboarding','platform_owner'], interval '10 minutes');
  RETURN jsonb_build_object('ok', true, 'tenant_id', v_tenant, 'branch_id', v_branch, 'invitation_id', v_invite);
END
$function$;--> statement-breakpoint

-- The queue of the console home (0445) with a name that waits for its second person.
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
  UNION ALL -- 0554: another name for a clinic that has had a bill, asked by one and approved by another
  SELECT 'clinic_name', c.id, c.tenant_id, c.requested_at, NULL, 1, NULL, c.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_name_changes c WHERE c.state = 'pending' AND (me.po OR c.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
     AND NOT public.vendor_lifecycle_superseded(q.id) -- _block names an old refusal or a lapsed approval first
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
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today AND public.vendor_invoice_payable(v.id, me.today) > 0 GROUP BY v.tenant_id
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
    FROM public.support_sessions s JOIN public.tenants_registry r ON r.id = s.tenant_id AND r.lifecycle_state <> 'closed'
   WHERE s.state = 'pending_approval' AND s.opened_by = p_staff AND p_roles && ARRAY['platform_owner','onboarding','support','vendor_auditor']
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete, or nobody holds Keuangan beside a Pemilik Platform (Profil says which)
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po HAVING count(*) > 0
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
      OR q.state = 'checked' AND q.expires_at > p_now AND (me.po OR (me.onb OR 'support' = ANY (p_roles)) AND q.asked_by = p_staff)
      OR q.state = 'used' AND q.reviewed_at IS NULL AND me.po)
     AND q.account_id <> (SELECT v.account_id FROM public.vendor_staff v WHERE v.id = p_staff)
  UNION ALL -- own domains of clinics: a step at Cloudflare by one of us, the second person, a broken one
  SELECT x.kind, NULL, NULL, min(x.since), NULL, count(*)::int, NULL, x.kind = 'domain_confirm' AND bool_and(x.mine)
    FROM (SELECT CASE public.site_domain_step(h) WHEN 'look' THEN 'domain_look' WHEN 'confirm' THEN 'domain_confirm' WHEN 'record' THEN 'domain_step' WHEN 'clean' THEN 'domain_step' END AS kind,
                 CASE WHEN h.state = 'checking' THEN coalesce(h.hand_at, h.state_since) ELSE h.state_since END AS since, h.hand_by = p_staff AS mine FROM me, public.site_hostnames h
           WHERE h.kind = 'own' AND (me.po OR me.onb OR 'support' = ANY (p_roles))) x
   WHERE x.kind IS NOT NULL GROUP BY x.kind;
END
$$;
