-- 0539_waiting_times: wfront (FF-5; PR-71, UX-6). Expand only.
-- "Masih lama?": what is known about who waits for whom at a branch now (visit_waits), and "dokter terlambat ... menit", entered once per person and day
-- (staff_delays: insert only, the newest row of the day counts, 0 takes it back). The estimate itself is made outside the database from these facts. No service name, no health word.
-- Rollback: the older image ignores the table and never calls the functions.
CREATE TABLE public.staff_delays (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	staff_id uuid NOT NULL,
	on_day date NOT NULL,
	minutes integer NOT NULL,
	recorded_by uuid NOT NULL,
	recorded_as text NOT NULL,
	recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT staff_delays_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT staff_delays_check CHECK (minutes BETWEEN 0 AND 240),
	CONSTRAINT staff_delays_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT staff_delays_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT staff_delays_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
	CONSTRAINT staff_delays_recorded_by_fk FOREIGN KEY (tenant_id, recorded_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX staff_delays_day_idx ON public.staff_delays USING btree (tenant_id, branch_id, on_day, staff_id);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.staff_delays', 'tenant-shared', 'visits', '{}', 'staff_delay_set (src/modules/visits/waiting/waiting.ts)', 'the branch where the person is late today');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.staff_delays', 'never');--> statement-breakpoint
ALTER TABLE public.staff_delays ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER staff_delays_guard BEFORE UPDATE OR DELETE ON public.staff_delays FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.staff_delays ENABLE ALWAYS TRIGGER staff_delays_guard;--> statement-breakpoint
CREATE TRIGGER staff_delays_no_truncate BEFORE TRUNCATE ON public.staff_delays FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_delays ENABLE ALWAYS TRIGGER staff_delays_no_truncate;--> statement-breakpoint

-- How late somebody is said to be today, in minutes; 0: not late.
CREATE FUNCTION public.staff_delay_today(p_tenant uuid, p_branch uuid, p_staff uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT d.minutes FROM public.staff_delays d WHERE d.tenant_id = p_tenant AND d.branch_id = p_branch AND d.staff_id = p_staff AND d.on_day = public.roster_today(p_tenant, p_branch)
                    ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1), 0)
$$;--> statement-breakpoint

CREATE FUNCTION public.staff_delay_set(p_branch uuid, p_staff uuid, p_minutes integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not say who is late' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 0 AND 240 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: minutes' USING ERRCODE = '22023';
  END IF;
  IF NOT coalesce(public.outage_subject(a.tenant_id, b.id, 'staff', p_staff), false) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: person not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.staff_delays (tenant_id, branch_id, staff_id, on_day, minutes, recorded_by, recorded_as)
  VALUES (a.tenant_id, b.id, p_staff, public.roster_today(a.tenant_id, b.id), p_minutes, a.staff_id, a.role) RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint

-- Who waits, since when, for whom, and what stands before them. `mine`: the reader wrote the talk before the doctor (the BC's own patient).
CREATE FUNCTION public.visit_waits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  d date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs','bc']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read who waits' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  d := public.roster_today(a.tenant_id, b.id);
  RETURN jsonb_build_object('now', clock_timestamp(), 'timezone', b.timezone,
    'people', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.display_name, 'doctor', x.doctor, 'late', public.staff_delay_today(a.tenant_id, b.id, x.id)) ORDER BY x.display_name, x.id)
      FROM (SELECT s.id, s.display_name, bool_or(sb.role = 'doctor') AS doctor FROM public.staff s JOIN public.staff_branches sb ON sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = b.id
             WHERE s.tenant_id = a.tenant_id AND sb.role IN ('doctor','nurse','therapist')
               AND EXISTS (SELECT 1 FROM public.staff_shifts h WHERE h.tenant_id = s.tenant_id AND h.staff_id = s.id AND h.branch_id = b.id AND h.shift_date = d AND h.kind = 'work')
               AND NOT public.staff_on_leave(a.tenant_id, s.id, b.id, d)
             GROUP BY s.id, s.display_name) x), '[]'::jsonb),
    'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'patient_id', v.patient_id, 'checked_in_at', v.checked_in_at,
               'starts_at', (SELECT public.appointment_expected(ap) FROM public.appointments ap WHERE ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id),
               'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment, 'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing,
               'assigned', (SELECT r.staff_id FROM public.visit_rooms r WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id ORDER BY r.set_at DESC, r.id DESC LIMIT 1),
               'mine', EXISTS (SELECT 1 FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.author_id = a.staff_id),
               'since', greatest(v.checked_in_at,
                          (SELECT max(i.sent_at) FROM public.intakes i WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id),
                          (SELECT max(e.signed_at) FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id),
                          (SELECT max(x.finished_at) FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id)),
               -- what the visit was booked for, in order; the services that were joined on arrival too
               'for', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', ap.performer_staff_id, 'minutes', public.booking_minutes(cv)) ORDER BY ap.starts_at, ap.id)
                        FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
                       WHERE ap.tenant_id = v.tenant_id AND ap.state = 'arrived'
                         AND (ap.id = v.appointment_id OR EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id AND j.appointment_id = ap.id))), '[]'::jsonb),
               -- with whom she is at this moment
               'with', coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', w.who, 'from', w.at)) FROM (
                          SELECT e.author_id AS who, e.created_at AS at FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'draft' AND v.doctor = 'in_progress'
                          UNION ALL
                          SELECT x.performer_staff_id, x.started_at FROM public.treatment_executions x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id AND x.state <> 'finished') w), '[]'::jsonb))
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = d), '[]'::jsonb),
    'coming', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ap.id, 'staff_id', ap.performer_staff_id, 'starts_at', public.appointment_expected(ap), 'minutes', public.booking_minutes(cv)) ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE b.timezone)::date = d), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_delay_today(uuid, uuid, uuid), public.staff_delay_set(uuid, uuid, integer), public.visit_waits(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_delay_set(uuid, uuid, integer), public.visit_waits(uuid) TO clinic_app;
