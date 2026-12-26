-- 0385_appointment_calls: g-front
-- Need "Daftar telepon janji besok" (24 December, PR-83): the front office calls the patients of the next day by hand and writes down who did not answer.
-- One row per unanswered call, never changed or deleted. Nothing is sent from here. A moved appointment is a new one, so it starts without calls.
-- Only a booked appointment that is still to come takes a call: a confirmed one needs none. Who may confirm may write a call (appointment_open).
-- Expand only: one table, two functions. Rollback: the older image never calls them.
CREATE TABLE public.appointment_call_attempts (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	appointment_id uuid NOT NULL,
	made_by uuid NOT NULL,
	made_as text NOT NULL,
	made_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT appointment_call_attempts_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT appointment_call_attempts_check CHECK (made_as IN ('owner','admin_pusat','manager','fo_cashier','central_cs')),
	CONSTRAINT appointment_call_attempts_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT appointment_call_attempts_appointment_fk FOREIGN KEY (tenant_id, branch_id, appointment_id) REFERENCES public.appointments(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT appointment_call_attempts_made_by_fk FOREIGN KEY (tenant_id, made_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX appointment_call_attempts_appointment_idx ON public.appointment_call_attempts USING btree (tenant_id, appointment_id, made_at);--> statement-breakpoint
-- No grant and no policy: only the functions below read and write it.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.appointment_call_attempts', 'tenant-shared', 'scheduling', '{}', 'appointment_call_note (src/modules/scheduling/appointments/appointments.ts)', 'branch of the appointment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.appointment_call_attempts', 'never');--> statement-breakpoint
ALTER TABLE public.appointment_call_attempts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER appointment_call_attempts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.appointment_call_attempts FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.appointment_call_attempts ENABLE ALWAYS TRIGGER appointment_call_attempts_guard;--> statement-breakpoint
CREATE TRIGGER appointment_call_attempts_no_truncate BEFORE TRUNCATE ON public.appointment_call_attempts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.appointment_call_attempts ENABLE ALWAYS TRIGGER appointment_call_attempts_no_truncate;--> statement-breakpoint

-- `p_seen`: how many unanswered calls the screen showed, so one call written from two screens counts once.
CREATE FUNCTION public.appointment_call_note(p_appointment uuid, p_seen integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments := public.appointment_open(p_appointment);
  v_n integer;
BEGIN
  IF p_seen IS NULL OR p_seen < 0 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: seen' USING ERRCODE = '22023';
  ELSIF ap.state <> 'booked' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_booked' USING ERRCODE = '55000';
  ELSIF ap.starts_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_too_late' USING ERRCODE = '55000';
  END IF;
  SELECT count(*)::integer INTO v_n FROM public.appointment_call_attempts x WHERE x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id;
  IF v_n <> p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_noted' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.appointment_call_attempts (tenant_id, branch_id, appointment_id, made_by, made_as)
  VALUES (ap.tenant_id, ap.branch_id, ap.id, public.app_staff_id(), public.app_acting_role());
  PERFORM public.audit_append('settings_change', 'appointment', ap.id, 'success', 'appointment_call_unanswered');
  RETURN v_n + 1;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_call_note(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_call_note(uuid, integer) TO clinic_app;--> statement-breakpoint

-- The unanswered calls of one branch day, by appointment: how many, when the last one was and who made it.
CREATE FUNCTION public.appointment_call_list(p_branch uuid, p_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the calls' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: date' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_object_agg(l.appointment_id, jsonb_build_object('n', l.n, 'last_at', l.made_at, 'last_by', s.display_name))
      FROM (SELECT DISTINCT ON (x.appointment_id) x.tenant_id, x.appointment_id, x.made_at, x.made_by, count(*) OVER (PARTITION BY x.appointment_id) AS n
              FROM public.appointments ap JOIN public.appointment_call_attempts x ON x.tenant_id = ap.tenant_id AND x.appointment_id = ap.id
             WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch
               AND ap.starts_at >= p_on::timestamp AT TIME ZONE b.timezone AND ap.starts_at < (p_on + 1)::timestamp AT TIME ZONE b.timezone
             ORDER BY x.appointment_id, x.made_at DESC, x.id DESC) l
      JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.made_by), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointment_call_list(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.appointment_call_list(uuid, date) TO clinic_app;
