-- Wave 20 lane w20-vendorip (R3, HYG-012 remainder / GAP-27, DEC-042 (1), DEC-141): the emergency terminal command
-- `pnpm vendor:allow-address <cidr> --operator "<name>" --reason "<10-500>"` (src/db/vendor-allow-address.ts). Run in the server terminal with the
-- migration (owner) database role, it adds ONE range to vendor_ip_allowlist while enforcement is on, so a platform owner locked out
-- of the console (dynamic office / home address) can sign in again. It never removes a range and never switches enforcement
-- (that stays vendor_console_ip_enforcement_set, platform owner, step-up; 0146).
--
--   vendor_allow_address(cidr, label, os_user, operator, reason): NOT a definer and NO grant: only the owner role (and a superuser) can execute
--   it, exactly like vendor_bootstrap (0032/0146); clinic_app, clinic_auth and clinic_vendor cannot. Same range rules as every other
--   allowlist writer (0032 vendor_ip_allowlist_set, 0166 vendor_console_ip_allowlist_set, and the table CHECK): a valid CIDR no wider
--   than /16 (IPv4) or /32 (IPv6), so 0.0.0.0/0 and ::/0 are refused. Refused while enforcement is off (nobody is locked out then:
--   add ranges from Konsol Vendor › Profil Vendor with step-up). The same range again is a logged no-op (idempotent).
--   An IPv4-mapped IPv6 range (inside ::ffff:0:0/96, masklen >= 96) is stored as its IPv4 range, because vendor_ip_norm (0032)
--   compares a mapped client address as IPv4: a mapped entry would otherwise be "added" yet never match.
--   Every outcome is one vendor_actions row (action vendor_allow_address, acting_role service:terminal, detail = the range) and, when
--   the operator, terminal user and reason are valid, one vendor_action_notes row: the operator named on the command line (the person;
--   in a container the OS user is always the image user), the OS user, the database role, and the reason.
--
--   vendor_action_notes: platform table, append-only (no update, delete or truncate), no grant to any app role; the free-text reason
--   lives here because vendor_actions.detail is restricted to address characters (0031).

CREATE TABLE public.vendor_action_notes (
  action_id uuid PRIMARY KEY REFERENCES public.vendor_actions (id) ON DELETE RESTRICT,
  operator text NOT NULL CHECK (length(btrim(operator)) BETWEEN 2 AND 80 AND operator !~ '[[:cntrl:]]'),
  os_user text NOT NULL CHECK (os_user ~ '^[A-Za-z0-9._-]{1,64}$'),
  db_role text NOT NULL DEFAULT session_user,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 10 AND 500)
);--> statement-breakpoint
ALTER TABLE public.vendor_action_notes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.vendor_action_notes FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.vendor_action_notes_keep() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'vendor_action_notes is append-only' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_action_notes_keep() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER vendor_action_notes_no_change BEFORE UPDATE OR DELETE ON public.vendor_action_notes FOR EACH ROW EXECUTE FUNCTION public.vendor_action_notes_keep();--> statement-breakpoint
CREATE TRIGGER vendor_action_notes_no_truncate BEFORE TRUNCATE ON public.vendor_action_notes FOR EACH STATEMENT EXECUTE FUNCTION public.vendor_action_notes_keep();--> statement-breakpoint
ALTER TABLE public.vendor_action_notes ENABLE ALWAYS TRIGGER vendor_action_notes_no_change;--> statement-breakpoint
ALTER TABLE public.vendor_action_notes ENABLE ALWAYS TRIGGER vendor_action_notes_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.vendor_action_notes', 'platform', 'vendor', '{}', 'vendor_allow_address (server terminal, owner role, DEC-042)', 'none');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.vendor_action_notes', 'never');--> statement-breakpoint

CREATE FUNCTION public.vendor_allow_address(p_cidr text, p_label text, p_os_user text, p_operator text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_cidr text;
  v_outcome text;
  v_code text;
  v_action uuid;
  v_noted boolean := coalesce(p_os_user, '') ~ '^[A-Za-z0-9._-]{1,64}$' AND length(btrim(coalesce(p_reason, ''))) BETWEEN 10 AND 500
                     AND length(btrim(coalesce(p_operator, ''))) BETWEEN 2 AND 80 AND coalesce(p_operator, '') !~ '[[:cntrl:]]';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('vendor_ip_allowlist', 0));
  BEGIN
    v_cidr := p_cidr::cidr::text;
  EXCEPTION WHEN others THEN
    v_cidr := NULL;
  END;
  -- IPv4-mapped IPv6 → IPv4 (as vendor_ip_norm compares client addresses); ::ffff:0.0.0.0/96 becomes 0.0.0.0/0 and is refused below.
  IF v_cidr IS NOT NULL AND family(v_cidr::cidr) = 6 AND masklen(v_cidr::cidr) >= 96 AND v_cidr::cidr <<= '::ffff:0:0/96'::cidr THEN
    v_cidr := set_masklen(substr(host(v_cidr::cidr), 8)::inet, masklen(v_cidr::cidr) - 96)::cidr::text;
  END IF;
  IF v_cidr IS NULL OR p_cidr !~ '^[0-9A-Fa-f:./]{2,64}$' OR NOT v_noted
     OR length(btrim(coalesce(p_label, ''))) NOT BETWEEN 2 AND 80 THEN
    v_outcome := 'denied'; v_code := 'invalid_input';
  ELSIF masklen(v_cidr::cidr) < (CASE family(v_cidr::cidr) WHEN 4 THEN 16 ELSE 32 END) THEN
    v_outcome := 'denied'; v_code := 'range_too_wide';
  ELSIF NOT coalesce((SELECT s.ip_enforced FROM public.vendor_console_settings s WHERE s.id = 1), true) THEN
    v_outcome := 'denied'; v_code := 'enforcement_off';
  ELSIF EXISTS (SELECT 1 FROM public.vendor_ip_allowlist a WHERE a.cidr = v_cidr) THEN
    v_outcome := 'success'; v_code := 'already_present';
  ELSE
    INSERT INTO public.vendor_ip_allowlist (cidr, label) VALUES (v_cidr, btrim(p_label));
    v_outcome := 'success'; v_code := 'added';
  END IF;
  -- The vendor_actions row as vendor_log (0032) writes it for a service with no tenant (no audit chain row), inserted here so its id
  -- comes back directly for the note.
  INSERT INTO public.vendor_actions (acting_role, action, outcome, reason_code, detail)
  VALUES ('service:terminal', 'vendor_allow_address', v_outcome, v_code, CASE WHEN v_cidr ~ '^[0-9A-Fa-f:./]{2,64}$' THEN v_cidr END)
  RETURNING id INTO v_action;
  IF v_noted THEN
    INSERT INTO public.vendor_action_notes (action_id, operator, os_user, reason) VALUES (v_action, btrim(p_operator), p_os_user, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('ok', v_outcome = 'success', 'reason', v_code, 'cidr', v_cidr);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.vendor_allow_address(text, text, text, text, text) FROM PUBLIC;
