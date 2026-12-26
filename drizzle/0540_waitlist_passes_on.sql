-- 0540_waitlist_passes_on: wfront (FF-7; PR-81, UX-5). Expand only.
-- Repairs 0114: a place that was declined was offered to nobody else. Now it goes to the next patient who waits: after "Tidak Mau", and after 30 minutes of opening
-- time without an answer when somebody else could take it. Nobody is offered the same place twice (waitlist_offers keeps every offer and how it ended).
-- Wishes (days, part of the day, person) decide who fits. waitlist_take books the place for the patient and closes the entry in one command.
-- Replaced from their last bodies: appointments_waitlist_offer, waitlist_offer_outcome, waitlist_list (all 0114).
-- Rollback: the older image reads the same list; the new columns are nullable and unknown to it.
ALTER TABLE public.waitlist_entries ADD COLUMN wish_days integer[], ADD COLUMN wish_parts text[], ADD COLUMN wish_staff_id uuid;--> statement-breakpoint
ALTER TABLE public.waitlist_entries ADD CONSTRAINT waitlist_entries_wish_check CHECK (
  (wish_days IS NULL OR cardinality(wish_days) BETWEEN 1 AND 6 AND wish_days <@ ARRAY[0,1,2,3,4,5,6])
  AND (wish_parts IS NULL OR cardinality(wish_parts) BETWEEN 1 AND 2 AND wish_parts <@ ARRAY['pagi','siang','sore'])) NOT VALID;--> statement-breakpoint
ALTER TABLE public.waitlist_entries VALIDATE CONSTRAINT waitlist_entries_wish_check;--> statement-breakpoint
ALTER TABLE public.waitlist_entries ADD CONSTRAINT waitlist_entries_wish_staff_fk FOREIGN KEY (tenant_id, wish_staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE TABLE public.waitlist_offers (
	id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	tenant_id uuid NOT NULL,
	branch_id uuid NOT NULL,
	entry_id uuid NOT NULL,
	appointment_id uuid NOT NULL,
	offered_at timestamp with time zone NOT NULL,
	outcome text,
	ended_at timestamp with time zone,
	ended_by uuid,
	CONSTRAINT waitlist_offers_tenant_id_id_key UNIQUE (tenant_id, id),
	CONSTRAINT waitlist_offers_once_key UNIQUE (tenant_id, entry_id, appointment_id),
	CONSTRAINT waitlist_offers_check CHECK ((outcome IS NULL) = (ended_at IS NULL) AND (outcome IS NULL OR outcome IN ('declined','lapsed','taken','booked'))),
	CONSTRAINT waitlist_offers_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
	CONSTRAINT waitlist_offers_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict,
	CONSTRAINT waitlist_offers_entry_fk FOREIGN KEY (tenant_id, entry_id) REFERENCES public.waitlist_entries(tenant_id, id) ON DELETE restrict,
	CONSTRAINT waitlist_offers_appointment_fk FOREIGN KEY (tenant_id, branch_id, appointment_id) REFERENCES public.appointments(tenant_id, branch_id, id) ON DELETE restrict,
	CONSTRAINT waitlist_offers_ended_by_fk FOREIGN KEY (tenant_id, ended_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict
);--> statement-breakpoint
CREATE INDEX waitlist_offers_appointment_idx ON public.waitlist_offers USING btree (tenant_id, appointment_id);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.waitlist_offers', 'tenant-shared', 'scheduling', '{}', 'waitlist_offer_to, waitlist_offer_end (src/modules/scheduling/waitlist)', 'the branch of the waitlist entry');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.waitlist_offers', 'never');--> statement-breakpoint
ALTER TABLE public.waitlist_offers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.waitlist_offers_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.outcome IS NOT NULL OR to_jsonb(NEW) - '{outcome,ended_at,ended_by}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{outcome,ended_at,ended_by}'::text[] THEN
    RAISE EXCEPTION 'an offer ends once and is never changed or deleted' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER waitlist_offers_guard BEFORE UPDATE OR DELETE ON public.waitlist_offers FOR EACH ROW EXECUTE FUNCTION public.waitlist_offers_guard();--> statement-breakpoint
ALTER TABLE public.waitlist_offers ENABLE ALWAYS TRIGGER waitlist_offers_guard;--> statement-breakpoint
CREATE TRIGGER waitlist_offers_no_truncate BEFORE TRUNCATE ON public.waitlist_offers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.waitlist_offers ENABLE ALWAYS TRIGGER waitlist_offers_no_truncate;--> statement-breakpoint

-- The place of an appointment that went is still there: in the future, and its person has nothing else at that time.
CREATE FUNCTION public.waitlist_place_free(ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ap.starts_at > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM public.resource_reservations r JOIN public.appointments o ON o.tenant_id = r.tenant_id AND o.id = r.appointment_id
           WHERE r.tenant_id = ap.tenant_id AND r.kind = 'staff' AND r.resource_id = ap.performer_staff_id AND r.active AND r.appointment_id <> ap.id
             AND r.starts_at < ap.ends_at AND ap.starts_at < r.ends_at AND NOT (o.state = 'held' AND o.hold_until <= clock_timestamp()))
$$;--> statement-breakpoint
-- Morning until 12.00, midday until 15.00, then afternoon and evening, by the clock of the branch.
CREATE FUNCTION public.waitlist_wish_fits(w public.waitlist_entries, ap public.appointments) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (w.wish_days IS NULL OR extract(dow FROM t.at)::integer = ANY (w.wish_days))
     AND (w.wish_parts IS NULL OR CASE WHEN t.at::time < time '12:00' THEN 'pagi' WHEN t.at::time < time '15:00' THEN 'siang' ELSE 'sore' END = ANY (w.wish_parts))
     AND (w.wish_staff_id IS NULL OR w.wish_staff_id = ap.performer_staff_id)
    FROM (SELECT ap.starts_at AT TIME ZONE b.timezone AS at FROM public.branches b WHERE b.tenant_id = ap.tenant_id AND b.id = ap.branch_id) t
$$;--> statement-breakpoint
-- Who is next for this place: waits longest, wants it, was not asked for it yet, is not the one who gave it up and has nothing else at that time.
CREATE FUNCTION public.waitlist_next(ap public.appointments) RETURNS public.waitlist_entries
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT w.* FROM public.waitlist_entries w
   WHERE w.tenant_id = ap.tenant_id AND w.branch_id = ap.branch_id AND w.state = 'waiting'
     AND w.item_id = (SELECT v.item_id FROM public.catalog_versions v WHERE v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id)
     AND public.waitlist_wish_fits(w, ap)
     AND public.patient_canonical(w.tenant_id, w.patient_id) <> public.patient_canonical(ap.tenant_id, ap.patient_id)
     AND NOT EXISTS (SELECT 1 FROM public.waitlist_offers o WHERE o.tenant_id = w.tenant_id AND o.entry_id = w.id AND o.appointment_id = ap.id)
     AND NOT EXISTS (SELECT 1 FROM public.appointments x WHERE x.tenant_id = w.tenant_id AND x.patient_id = ANY (public.patient_cluster(w.tenant_id, public.patient_canonical(w.tenant_id, w.patient_id)))
                        AND x.state IN ('held','booked','confirmed') AND public.appointment_live(x) AND x.starts_at < ap.ends_at AND ap.starts_at < x.ends_at)
   ORDER BY w.created_at, w.id LIMIT 1
$$;--> statement-breakpoint
CREATE FUNCTION public.waitlist_offer_to(w public.waitlist_entries, ap public.appointments, p_now timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.waitlist_entries SET state = 'offered', offered_appointment_id = ap.id, offered_at = p_now WHERE tenant_id = w.tenant_id AND id = w.id;
  INSERT INTO public.waitlist_offers (tenant_id, branch_id, entry_id, appointment_id, offered_at) VALUES (w.tenant_id, w.branch_id, w.id, ap.id, p_now);
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT w.tenant_id, 'waitlist_offer', r, w.branch_id, 'waitlist_entry', w.id FROM unnest(ARRAY['fo_cashier','central_cs','manager']) r;
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
  VALUES (w.tenant_id, w.branch_id, 'WaitlistOffered', 'waitlist_entry', w.id, NULL, NULL, p_now,
          jsonb_build_object('waitlist_entry_id', w.id, 'appointment_id', ap.id, 'branch_id', w.branch_id, 'patient_id', w.patient_id));
END
$$;--> statement-breakpoint
-- The offer of an entry ends (declined, lapsed, taken by somebody else): the entry waits again. An offer from before this migration gets its row now.
CREATE FUNCTION public.waitlist_offer_end(w public.waitlist_entries, p_outcome text, p_by uuid) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.waitlist_offers (tenant_id, branch_id, entry_id, appointment_id, offered_at) VALUES (w.tenant_id, w.branch_id, w.id, w.offered_appointment_id, w.offered_at)
  ON CONFLICT (tenant_id, entry_id, appointment_id) DO NOTHING;
  UPDATE public.waitlist_offers SET outcome = p_outcome, ended_at = clock_timestamp(), ended_by = p_by
   WHERE tenant_id = w.tenant_id AND entry_id = w.id AND appointment_id = w.offered_appointment_id AND outcome IS NULL;
  IF p_outcome <> 'booked' THEN
    UPDATE public.waitlist_entries SET state = 'waiting', offered_appointment_id = NULL, offered_at = NULL WHERE tenant_id = w.tenant_id AND id = w.id;
  END IF;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.waitlist_pass(ap public.appointments) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w public.waitlist_entries;
BEGIN
  IF NOT public.waitlist_place_free(ap) THEN
    RETURN;
  END IF;
  w := public.waitlist_next(ap);
  IF w.id IS NOT NULL THEN
    PERFORM public.waitlist_offer_to(w, ap, clock_timestamp());
  END IF;
END
$$;--> statement-breakpoint
-- The branch was open for the whole half hour before p_now: nobody can answer at night.
CREATE FUNCTION public.waitlist_waited(p_tenant uuid, p_branch uuid, p_offered timestamptz, p_now timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_offered <= p_now - interval '30 minutes' AND EXISTS (
    SELECT 1 FROM public.branches b JOIN public.branch_hours h ON h.tenant_id = b.tenant_id AND h.branch_id = b.id
     WHERE b.tenant_id = p_tenant AND b.id = p_branch AND h.weekday = extract(dow FROM p_now AT TIME ZONE b.timezone)
       AND ((p_now - interval '30 minutes') AT TIME ZONE b.timezone)::date = (p_now AT TIME ZONE b.timezone)::date
       AND h.opens <= ((p_now - interval '30 minutes') AT TIME ZONE b.timezone)::time AND (p_now AT TIME ZONE b.timezone)::time <= h.closes
       AND NOT EXISTS (SELECT 1 FROM public.branch_closures c WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_on = (p_now AT TIME ZONE b.timezone)::date
                          AND (c.from_time IS NULL OR c.from_time < (p_now AT TIME ZONE b.timezone)::time AND ((p_now - interval '30 minutes') AT TIME ZONE b.timezone)::time < c.until_time)))
$$;--> statement-breakpoint
-- Offers whose place is gone or whose half hour is over. Without somebody else who could take it an offer stays with the one who has it.
CREATE FUNCTION public.waitlist_sweep(p_tenant uuid, p_branch uuid, p_now timestamptz) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  w public.waitlist_entries;
  ap public.appointments;
  v_n integer := 0;
BEGIN
  FOR w IN SELECT * FROM public.waitlist_entries x WHERE x.tenant_id = p_tenant AND (p_branch IS NULL OR x.branch_id = p_branch) AND x.state = 'offered' ORDER BY x.offered_at, x.id LOOP
    SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = p_tenant AND x.id = w.offered_appointment_id;
    IF NOT public.waitlist_place_free(ap) THEN
      PERFORM public.waitlist_offer_end(w, 'taken', NULL);
      v_n := v_n + 1;
    ELSIF public.waitlist_waited(p_tenant, w.branch_id, w.offered_at, p_now) AND (public.waitlist_next(ap)).id IS NOT NULL THEN
      PERFORM public.waitlist_offer_end(w, 'lapsed', NULL);
      PERFORM public.waitlist_pass(ap);
      v_n := v_n + 1;
    END IF;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.waitlist_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'waitlist_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  RETURN public.waitlist_sweep(p_tenant, NULL, coalesce(p_now, clock_timestamp()));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.appointments_waitlist_offer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','rescheduled') AND NEW.starts_at > clock_timestamp() THEN
    PERFORM public.waitlist_pass(NEW);
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.waitlist_offer_outcome(p_entry uuid, p_offered uuid, p_booked_appointment uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.waitlist_actor(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']);
  w public.waitlist_entries := public.waitlist_entry_for(a, p_entry);
  ap public.appointments;
BEGIN
  IF w.state <> 'offered' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_offered' USING ERRCODE = '55000';
  END IF;
  IF p_offered IS NULL OR w.offered_appointment_id <> p_offered THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: offer_changed' USING ERRCODE = '55000';
  END IF;
  IF p_booked_appointment IS NULL THEN
    PERFORM public.waitlist_offer_end(w, 'declined', a.staff_id);
    PERFORM public.audit_append('settings_change', 'waitlist_entry', w.id, 'success', 'waitlist_offer_declined');
    SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = w.tenant_id AND x.id = p_offered;
    PERFORM public.waitlist_pass(ap); -- the next one who waits (FF-7)
    RETURN 'waiting';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = w.tenant_id AND x.id = p_booked_appointment;
  IF ap.id IS NULL OR ap.branch_id <> w.branch_id OR public.patient_canonical(ap.tenant_id, ap.patient_id) <> public.patient_canonical(w.tenant_id, w.patient_id)
     OR NOT EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id AND v.item_id = w.item_id)
     OR NOT public.appointment_live(ap) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: booked_appointment' USING ERRCODE = '22023';
  END IF;
  PERFORM public.waitlist_offer_end(w, 'booked', a.staff_id);
  UPDATE public.waitlist_entries SET state = 'booked', booked_appointment_id = ap.id, offered_appointment_id = NULL, offered_at = NULL,
         closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp(), close_reason = 'booked'
   WHERE tenant_id = w.tenant_id AND id = w.id;
  PERFORM public.audit_append('settings_change', 'waitlist_entry', w.id, 'success', 'waitlist_booked');
  RETURN 'booked';
END
$$;--> statement-breakpoint
-- Ambil Slot Ini: books the offered place for the patient, with its person, and closes the entry; or nothing is kept.
CREATE FUNCTION public.waitlist_take(p_entry uuid, p_offered uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.waitlist_actor(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']);
  w public.waitlist_entries := public.waitlist_entry_for(a, p_entry);
  ap public.appointments;
  v_version uuid;
  r jsonb;
BEGIN
  IF w.state <> 'offered' OR p_offered IS NULL OR w.offered_appointment_id <> p_offered THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: offer_changed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = w.tenant_id AND x.id = p_offered;
  SELECT v.id INTO v_version FROM public.catalog_versions v WHERE v.tenant_id = w.tenant_id AND v.item_id = w.item_id AND v.state = 'active';
  r := public.booking_create(w.branch_id, public.patient_canonical(w.tenant_id, w.patient_id), v_version, ap.starts_at, ap.performer_staff_id, 'staff', NULL, NULL, NULL, false);
  PERFORM public.waitlist_offer_outcome(w.id, p_offered, (r ->> 'appointment_id')::uuid);
  RETURN r;
END
$$;--> statement-breakpoint
-- The wishes of an open entry; empty means "any".
CREATE FUNCTION public.waitlist_wish_set(p_entry uuid, p_days integer[], p_parts text[], p_staff uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.waitlist_actor(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']);
  w public.waitlist_entries := public.waitlist_entry_for(a, p_entry);
BEGIN
  IF w.state NOT IN ('waiting','offered') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: waitlist_closed' USING ERRCODE = '55000';
  END IF;
  IF NOT coalesce(p_days, '{}') <@ ARRAY[0,1,2,3,4,5,6] OR NOT coalesce(p_parts, '{}') <@ ARRAY['pagi','siang','sore'] OR cardinality(p_days) > 7 OR cardinality(p_parts) > 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: wishes' USING ERRCODE = '22023';
  END IF;
  IF p_staff IS NOT NULL AND NOT coalesce(public.outage_subject(w.tenant_id, w.branch_id, 'staff', p_staff), false) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: person not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.waitlist_entries SET wish_days = (SELECT array_agg(DISTINCT d ORDER BY d) FROM unnest(p_days) d HAVING count(DISTINCT d) < 7), -- every day is no wish
         wish_parts = (SELECT array_agg(DISTINCT x ORDER BY x) FROM unnest(p_parts) x HAVING count(DISTINCT x) < 3), wish_staff_id = p_staff
   WHERE tenant_id = w.tenant_id AND id = w.id;
  PERFORM public.audit_append('settings_change', 'waitlist_entry', w.id, 'success', 'waitlist_wishes_set');
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.waitlist_entries_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'a waitlist entry is never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'waiting' OR NEW.offered_appointment_id IS NOT NULL OR NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a waitlist entry starts waiting' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- FF-7: the wishes of an open entry may change while nothing else does
  IF OLD.state IN ('waiting','offered') AND to_jsonb(NEW) - '{wish_days,wish_parts,wish_staff_id}'::text[] = to_jsonb(OLD) - '{wish_days,wish_parts,wish_staff_id}'::text[] THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.item_id, NEW.command_key, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.item_id, OLD.command_key, OLD.created_by, OLD.created_as, OLD.created_at)
     OR NOT ((OLD.state, NEW.state) IN (('waiting','offered'), ('offered','waiting'), ('offered','booked'), ('waiting','removed'), ('offered','removed'))) THEN
    RAISE EXCEPTION 'a waitlist entry keeps its identity and moves only along its states' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.waitlist_list(p_branch uuid, p_item uuid DEFAULT NULL::uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.waitlist_actor(ARRAY['owner','admin_pusat','manager','fo_cashier','central_cs']);
BEGIN
  IF p_branch IS NULL OR a.branch_id IS NOT NULL AND p_branch <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  PERFORM public.waitlist_sweep(a.tenant_id, p_branch, clock_timestamp()); -- what the list shows can still be taken
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', w.id, 'item_id', w.item_id, 'state', w.state, 'patient_id', w.patient_id,
             'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'offered_appointment_id', w.offered_appointment_id,
             'offered_starts_at', ap.starts_at, 'created_at', w.created_at, 'offered_at', w.offered_at, 'offered_staff', s.display_name,
             'wish_days', w.wish_days, 'wish_parts', w.wish_parts, 'wish_staff_id', w.wish_staff_id, 'wish_staff', f.display_name) ORDER BY w.created_at, w.id)
      FROM public.waitlist_entries w
      JOIN public.patients pt ON pt.tenant_id = w.tenant_id AND pt.id = w.patient_id
      LEFT JOIN public.appointments ap ON ap.tenant_id = w.tenant_id AND ap.id = w.offered_appointment_id
      LEFT JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.performer_staff_id
      LEFT JOIN public.staff f ON f.tenant_id = w.tenant_id AND f.id = w.wish_staff_id
     WHERE w.tenant_id = a.tenant_id AND w.branch_id = p_branch AND w.state IN ('waiting','offered')
       AND (p_item IS NULL OR w.item_id = p_item)
       AND public.waitlist_entries_readable(w.tenant_id, w.branch_id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.waitlist_offers_guard(), public.waitlist_place_free(public.appointments), public.waitlist_wish_fits(public.waitlist_entries, public.appointments), public.waitlist_next(public.appointments),
  public.waitlist_offer_to(public.waitlist_entries, public.appointments, timestamptz), public.waitlist_offer_end(public.waitlist_entries, text, uuid), public.waitlist_pass(public.appointments),
  public.waitlist_waited(uuid, uuid, timestamptz, timestamptz), public.waitlist_sweep(uuid, uuid, timestamptz), public.waitlist_scan_tenant(uuid, timestamptz), public.waitlist_take(uuid, uuid),
  public.waitlist_wish_set(uuid, integer[], text[], uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.waitlist_scan_tenant(uuid, timestamptz), public.waitlist_take(uuid, uuid), public.waitlist_wish_set(uuid, integer[], text[], uuid) TO clinic_app;
