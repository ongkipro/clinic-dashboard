-- 0667_desk_undo_search_calls: wave-37 lane meja (rows 5, 8, 9). Expand only:
--   - Row C (searches): rank best match first, limit 21 (one more than shown) in queue_patient_search,
--     package_patient_search, patient_matches, and preserve rank order in patient_match_rows.
--   - Row B (TV): add called_at ms timestamp ('at') to queue_display_feed.
--   - Row A (Batalkan Kedatangan): nullable columns + constraints on visits, updated visits_guard,
--     appointments_guard, visit_check_in, new visit_arrival_cancel, and cancel_reason IS NULL across readers.
-- R3 (visits, commission readers): REVIEW_REQUIRED
--
-- Replaced function starting bodies:
--   queue_patient_search      drizzle/0574_desk_day.sql:386
--   package_patient_search    drizzle/0091_packages.sql:2122
--   patient_matches           drizzle/0057_patients.sql:244
--   patient_match_rows        drizzle/0067_patient_merges.sql:197
--   queue_display_feed        drizzle/0574_desk_day.sql:419
--   visit_check_in               drizzle/0067_patient_merges.sql:549
--   visits_guard                 drizzle/0063_visits.sql:59
--   appointments_guard           drizzle/0495_unavailable_now.sql:540
--   branch_day_recap             drizzle/0508_day_recap_handover.sql:211
--   campaign_members             drizzle/0243_promo_rules.sql:908
--   commission_accrue_line       drizzle/0255_commission_earned.sql:1286
--   commission_new_patient_staff drizzle/0255_commission_earned.sql:219
--   growth_counts                drizzle/0377_patient_sources.sql:192
--   dashboard_home               drizzle/0470_expense_debt_and_checks.sql:137
--   dashboard_kpi                drizzle/0658_prepaid_expiry_speed.sql:4
--   followup_scan_tenant         drizzle/0625_appointment_ahead.sql:8
--   automation_scan_tenant       drizzle/0625_appointment_ahead.sql:192
--   lost_patient_rows            drizzle/0535_lost_patients.sql:24
--   lead_checked_in_visit        drizzle/0107_leads.sql:249
--   lost_followups_create        drizzle/0625_appointment_ahead.sql:353
--   patient_is_new               drizzle/0277_deposit_hold_terms.sql:198
--   patient_source_now           drizzle/0413_growth_review_repairs.sql:207
--   report_k21                   drizzle/0130_report_readers.sql:62
--   report_k28                   drizzle/0389_report_wait_use.sql:8
--   report_patient_return        drizzle/0535_lost_patients.sql:125
--   quality_year                 drizzle/0397_quality_and_recap.sql:124
--   recap_activity               drizzle/0397_quality_and_recap.sql:163
--   report_lost_patients         drizzle/0625_appointment_ahead.sql:405
--   visits_today                 drizzle/0574_desk_day.sql:59
--   queue_board                  drizzle/0067_patient_merges.sql:607
--   complaint_visits             drizzle/0257_complaint_rules.sql:486
--   complaint_flag_options       drizzle/0074_complaints.sql:599
--   incident_patient_options     drizzle/0227_safety_registers.sql:736
--   pemeriksaan_visits           drizzle/0583_requests_end_with_visit.sql:306
--   pendampingan_visits          drizzle/0583_requests_end_with_visit.sql:337
--   export_snapshot_read         drizzle/0492_note_fields_observations.sql:425
--   report_clinic_cancellations  drizzle/0236_report_review_readers.sql
--   invoice_visit                drizzle/0611_outside_review_a.sql
--   letter_create, letter_options drizzle/0663_letter_after_visit.sql (joined after the lanes: need cancel_reason of this file)
--   patient_search               drizzle/0666_guardian_edits.sql (same, and the phone numbers read once)

-- ── Row C: ranked patient searches (LIMIT 21) ───────────────────────────────────────────────────────────────

-- queue_patient_search (on drizzle/0574_desk_day.sql:386): rank 0 MRN/phone, 1 name prefix, 2 word prefix, 3 rest; LIMIT 21.
CREATE OR REPLACE FUNCTION public.queue_patient_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  q text := btrim(coalesce(p_query, ''));
  esc text := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  -- Phone digits; a local leading 0 is the country code 62 (contact points are stored +62…).
  digits text := regexp_replace(regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g'), '^0', '62');
  raw_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
  v_mrn text := public.patient_mrn_typed(p_query);
  v_phone uuid[] := '{}';
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients here' USING ERRCODE = '42501';
  END IF;
  IF length(q) < 2 OR length(q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  -- The numbers are read once and not once for each patient: contact_points has no index that this match can use.
  IF length(raw_digits) >= 6 THEN
    SELECT coalesce(array_agg(DISTINCT public.patient_canonical(c.tenant_id, c.patient_id)), '{}') INTO v_phone FROM public.contact_points c
     WHERE c.tenant_id = a.tenant_id AND c.kind = 'phone' AND (right(regexp_replace(c.value, '[^0-9]', '', 'g'), length(digits)) = digits OR right(c.value, length(raw_digits)) = raw_digits);
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(x ORDER BY r, name, id) FROM (
      SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
               'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                  FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary)) AS x,
             CASE
               WHEN EXISTS (SELECT 1 FROM public.patients m WHERE m.tenant_id = p.tenant_id AND m.id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND m.mrn IN (upper(q), v_mrn))
                 OR p.id = ANY (v_phone) THEN 0
               WHEN p.full_name ILIKE esc || '%' THEN 1
               WHEN p.full_name ILIKE '% ' || esc || '%' THEN 2
               ELSE 3
             END AS r,
             p.full_name AS name,
             p.id AS id
        FROM public.patients p
       WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: survivors only, matched over the cluster
         AND (p.full_name ILIKE '%' || esc || '%'
              OR EXISTS (SELECT 1 FROM public.patients m WHERE m.tenant_id = p.tenant_id AND m.id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND m.mrn IN (upper(q), v_mrn))
              OR p.id = ANY (v_phone))
       ORDER BY r, p.full_name, p.id LIMIT 21) s), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- package_patient_search (on drizzle/0091_packages.sql:2122): match typed MRN, rank best first (auditor never matches or ranks by name), LIMIT 21.
CREATE OR REPLACE FUNCTION public.package_patient_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  q text := btrim(coalesce(p_query, ''));
  esc text := replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_');
  v_mrn text := public.patient_mrn_typed(q);
BEGIN
  IF length(q) < 2 THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.r, x.ord, x.id) FROM (
      SELECT public.kasir_patient_json(p.tenant_id, p.id, a.role = 'auditor') || jsonb_build_object('balance', public.balance_of(p.tenant_id, p.id),
               'active_packages', (SELECT count(*) FROM public.packages pk WHERE pk.tenant_id = p.tenant_id AND pk.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND pk.state = 'active')) j,
             CASE
               WHEN p.mrn = upper(q) OR p.mrn = v_mrn THEN 0
               WHEN a.role <> 'auditor' AND p.full_name ILIKE esc || '%' THEN 1
               WHEN a.role <> 'auditor' AND p.full_name ILIKE '% ' || esc || '%' THEN 2
               ELSE 3
             END AS r,
             CASE WHEN a.role = 'auditor' THEN p.mrn ELSE p.full_name END AS ord,
             p.id AS id
        FROM public.patients p
       WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id)
         AND (p.mrn ILIKE esc || '%' OR p.mrn = v_mrn OR a.role <> 'auditor' AND p.full_name ILIKE '%' || esc || '%')
       ORDER BY r, ord, p.id LIMIT 21) x), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- patient_match_rows (on drizzle/0067_patient_merges.sql:197): keep caller's rank order in p_ids.
CREATE OR REPLACE FUNCTION public.patient_match_rows(p_tenant uuid, p_ids uuid[]) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name,
                                               'birth_year', extract(year FROM p.birth_date)::int,
                                               'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                                                  FROM public.contact_points c
                                                                 WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary))
                            ORDER BY array_position(ARRAY(SELECT public.patient_canonical(p_tenant, u.x) FROM unnest(p_ids) WITH ORDINALITY u(x, n) ORDER BY u.n), p.id), p.full_name, p.mrn), '[]'::jsonb)
    FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = ANY (ARRAY(SELECT public.patient_canonical(p_tenant, x) FROM unnest(p_ids) x)) -- T-042
$$;--> statement-breakpoint

-- patient_matches (on drizzle/0057_patients.sql:244): rank best first, count merged records once by canonical id, LIMIT 21.
CREATE OR REPLACE FUNCTION public.patient_matches(p_phone text, p_name text, p_birth date, p_mrn text, p_identity_bidx text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  v_phone text := public.patient_phone_norm(p_phone);
  v_name text := btrim(coalesce(p_name, ''));
  esc text := replace(replace(replace(v_name, '\', '\\'), '%', '\%'), '_', '\_');
  v_ids uuid[];
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NULL OR NOT public.app_role_in(ARRAY['fo_cashier','central_cs']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients for registration' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(id ORDER BY r, name, id) INTO v_ids FROM (
    SELECT public.patient_canonical(p.tenant_id, p.id) AS id,
           min(CASE
                 WHEN (v_phone IS NOT NULL AND EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.value = v_phone))
                   OR (p_mrn IS NOT NULL AND p.mrn = upper(btrim(p_mrn)))
                   OR (p_identity_bidx IS NOT NULL AND p.identity_bidx = p_identity_bidx) THEN 0
                 WHEN length(v_name) >= 2 AND (p.full_name ILIKE esc || '%' OR (p_birth IS NOT NULL AND lower(btrim(p.full_name)) = lower(v_name) AND p.birth_date = p_birth)) THEN 1
                 WHEN length(v_name) >= 2 AND p.full_name ILIKE '% ' || esc || '%' THEN 2
                 ELSE 3
               END) AS r,
           min(p.full_name) AS name
      FROM public.patients p
     WHERE p.tenant_id = v_tenant AND (
           (v_phone IS NOT NULL AND EXISTS (SELECT 1 FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.value = v_phone))
        OR (length(v_name) >= 2 AND p_birth IS NOT NULL AND lower(btrim(p.full_name)) = lower(v_name) AND p.birth_date = p_birth)
        OR (length(v_name) >= 2 AND p_birth IS NULL AND p.full_name ILIKE '%' || esc || '%')
        OR (p_mrn IS NOT NULL AND p.mrn = upper(btrim(p_mrn)))
        OR (p_identity_bidx IS NOT NULL AND p.identity_bidx = p_identity_bidx))
     GROUP BY public.patient_canonical(p.tenant_id, p.id)
     ORDER BY r, name, id LIMIT 21) m;
  RETURN public.patient_match_rows(v_tenant, coalesce(v_ids, '{}'));
END
$$;--> statement-breakpoint

-- ── Row B: TV call timestamps ────────────────────────────────────────────────────────────────────────────────

-- queue_display_feed (on drizzle/0574_desk_day.sql:419): add 'at' (called_at ms) to each entry of 'current'.
CREATE OR REPLACE FUNCTION public.queue_display_feed(p_token_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  x public.queue_displays;
  b public.branches;
  s jsonb;
  d date;
BEGIN
  IF coalesce(p_token_hash, '') !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT q.* INTO x FROM public.queue_displays q JOIN public.tenants_registry tr ON tr.id = q.tenant_id
   WHERE q.token_hash = p_token_hash AND q.revoked_at IS NULL AND tr.lifecycle_state IN ('live','suspended');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = x.tenant_id AND id = x.branch_id;
  s := public.queue_settings(x.tenant_id, x.branch_id);
  d := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'branch', b.name, 'timezone', b.timezone, 'orientation', coalesce(s ->> 'orientasi', 'landscape'), 'voice', coalesce((s ->> 'suara')::boolean, false),
    'current', coalesce((SELECT jsonb_agg(jsonb_build_object('number', c.n, 'room', c.room, 'at', (extract(epoch FROM c.at) * 1000)::bigint) ORDER BY c.at DESC) FROM (
        SELECT public.queue_number(t) AS n, r.name AS room, t.called_at AS at
          FROM public.queue_tickets t JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'called'
           AND coalesce(t.called_at > public.visit_served_at(t.tenant_id, t.visit_id), true) -- 0574: beingServed (queue.ts): a call after the start stays
         ORDER BY t.called_at DESC LIMIT 6) c), '[]'::jsonb),
    'next', coalesce((SELECT jsonb_agg(w.n ORDER BY w.seq) FROM (
        SELECT public.queue_number(t) AS n, t.seq FROM public.queue_tickets t
         WHERE t.tenant_id = x.tenant_id AND t.branch_id = x.branch_id AND t.queue_date = d AND t.state = 'waiting'
           AND public.visit_served_at(t.tenant_id, t.visit_id) IS NULL -- 0229
         ORDER BY t.seq LIMIT 6) w), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- ── Row A: Batalkan Kedatangan ──────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.visits ADD COLUMN appointment_was text;--> statement-breakpoint
ALTER TABLE public.visits ADD COLUMN cancel_reason text;--> statement-breakpoint
ALTER TABLE public.visits ADD COLUMN cancelled_appointment_id uuid;--> statement-breakpoint
ALTER TABLE public.visits ADD CONSTRAINT visits_appointment_was_check CHECK (appointment_was IS NULL OR appointment_was IN ('booked','confirmed')) NOT VALID;--> statement-breakpoint
ALTER TABLE public.visits VALIDATE CONSTRAINT visits_appointment_was_check;--> statement-breakpoint
ALTER TABLE public.visits ADD CONSTRAINT visits_cancel_check CHECK ((cancel_reason IS NULL OR cancel_reason IN ('wrong_patient','not_here','other') AND closed_at IS NOT NULL) AND (cancelled_appointment_id IS NULL OR cancel_reason IS NOT NULL AND appointment_id IS NULL)) NOT VALID;--> statement-breakpoint
ALTER TABLE public.visits VALIDATE CONSTRAINT visits_cancel_check;--> statement-breakpoint
ALTER TABLE public.visits ADD CONSTRAINT visits_cancelled_appointment_fk FOREIGN KEY (tenant_id, branch_id, cancelled_appointment_id) REFERENCES public.appointments (tenant_id, branch_id, id) ON DELETE restrict NOT VALID;--> statement-breakpoint
ALTER TABLE public.visits VALIDATE CONSTRAINT visits_cancelled_appointment_fk;--> statement-breakpoint
ALTER TABLE public.visits DROP CONSTRAINT visits_kind_check;--> statement-breakpoint
ALTER TABLE public.visits ADD CONSTRAINT visits_kind_check CHECK (kind IN ('booked','walk_in') AND ((kind = 'booked') = (coalesce(appointment_id, cancelled_appointment_id) IS NOT NULL))) NOT VALID;--> statement-breakpoint
ALTER TABLE public.visits VALIDATE CONSTRAINT visits_kind_check;--> statement-breakpoint

-- visit_check_in (on drizzle/0067_patient_merges.sql:549)
CREATE OR REPLACE FUNCTION public.visit_check_in(p_appointment uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  ap public.appointments;
  b public.branches;
  v public.visits;
BEGIN
  PERFORM public.booking_expire_holds(a.tenant_id);
  SELECT * INTO ap FROM public.appointments WHERE tenant_id = a.tenant_id AND id = p_appointment FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  IF ap.state NOT IN ('booked','confirmed') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF (ap.starts_at AT TIME ZONE b.timezone)::date <> (clock_timestamp() AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: not_today' USING ERRCODE = '22023';
  END IF;
  IF clock_timestamp() < ap.starts_at - interval '2 hours' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: too_early' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = ap.branch_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, ap.patient_id))) AND x.closed_at IS NULL) THEN -- T-042
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_open' USING ERRCODE = '55000';
  END IF;
  UPDATE public.appointments SET state = 'arrived', state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
   WHERE tenant_id = ap.tenant_id AND id = ap.id;
  INSERT INTO public.visits (tenant_id, branch_id, patient_id, appointment_id, appointment_was, kind, checked_in_by)
  VALUES (a.tenant_id, ap.branch_id, ap.patient_id, ap.id, ap.state, 'booked', a.staff_id)
  RETURNING * INTO v;
  PERFORM public.queue_issue(v); -- T-048: every check-in gets the next number of the day
  PERFORM public.visit_changed(v, 'VisitCheckedIn', 'visit_checked_in');
  RETURN v.id;
END
$$;--> statement-breakpoint

-- visits_guard (on drizzle/0063_visits.sql:59)
CREATE OR REPLACE FUNCTION public.visits_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.visits := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'visits are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'a visit opens open' USING ERRCODE = '42501';
    END IF;
    IF NEW.cancel_reason IS NOT NULL OR NEW.cancelled_appointment_id IS NOT NULL THEN
      RAISE EXCEPTION 'a visit opens uncancelled' USING ERRCODE = '42501';
    END IF;
    IF NEW.appointment_id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.appointments ap
          WHERE ap.tenant_id = NEW.tenant_id AND ap.branch_id = NEW.branch_id AND ap.id = NEW.appointment_id
            AND ap.patient_id = NEW.patient_id AND ap.state = 'arrived') THEN
      RAISE EXCEPTION 'a booked visit opens on its arrived appointment' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL AND NEW.cancel_reason IS NOT NULL
     AND NEW.appointment_id IS NULL AND NEW.cancelled_appointment_id IS NOT DISTINCT FROM OLD.appointment_id
     AND NEW.left_reason IS NULL
     AND (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.kind, NEW.checked_in_at, NEW.checked_in_by, NEW.created_at, NEW.appointment_was, NEW.purpose)
         IS NOT DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.kind, OLD.checked_in_at, OLD.checked_in_by, OLD.created_at, OLD.appointment_was, OLD.purpose) THEN
    IF NEW.payment IN ('in_progress','blocked') OR NEW.dispensing IN ('in_progress','blocked') OR NEW.treatment IN ('in_progress','blocked') THEN
      RAISE EXCEPTION 'a visit does not close while a blocker holds' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.appointment_id, NEW.kind, NEW.checked_in_at, NEW.checked_in_by, NEW.created_at,
      NEW.appointment_was, NEW.cancel_reason, NEW.cancelled_appointment_id)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.appointment_id, OLD.kind, OLD.checked_in_at, OLD.checked_in_by, OLD.created_at,
      OLD.appointment_was, OLD.cancel_reason, OLD.cancelled_appointment_id) THEN
    RAISE EXCEPTION 'a visit keeps its branch, patient, appointment and check-in' USING ERRCODE = '42501';
  END IF;
  IF OLD.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'a closed visit is final' USING ERRCODE = '42501';
  END IF;
  IF NEW.closed_at IS NOT NULL AND (NEW.payment IN ('in_progress','blocked') OR NEW.dispensing IN ('in_progress','blocked') OR NEW.treatment IN ('in_progress','blocked')) THEN
    RAISE EXCEPTION 'a visit does not close while a blocker holds' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- appointments_guard (on drizzle/0495_unavailable_now.sql:540)
CREATE OR REPLACE FUNCTION public.appointments_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.appointments := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || r.tenant_id::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'appointments are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- T-045: an appointment is created held or booked; the later states come from the writers.
    IF NEW.state NOT IN ('held','booked') THEN
      RAISE EXCEPTION 'an appointment is created held or booked' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- appointment_replace_staff: another performer for a scheduled appointment whose performer no longer works at the branch at that time or is away then (0495),
  -- or back to the person the patient booked; nothing else changes. The performer's own reservation was released first; the room and the devices stay reserved (0275).
  IF NEW.performer_staff_id IS DISTINCT FROM OLD.performer_staff_id AND (OLD.state IN ('booked','confirmed','arrived') OR OLD.state = 'held' AND OLD.hold_until > clock_timestamp())
     AND to_jsonb(NEW) - 'performer_staff_id' = to_jsonb(OLD) - 'performer_staff_id'
     AND (public.appointment_needs_staff(OLD) OR NEW.performer_staff_id = public.appointment_first_staff(OLD))
     AND NOT EXISTS (SELECT 1 FROM public.resource_reservations rr
                      WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.kind = 'staff' AND rr.active) THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.patient_id, NEW.catalog_version_id, NEW.performer_staff_id, NEW.starts_at, NEW.ends_at,
      NEW.channel, NEW.source, NEW.campaign, NEW.note, NEW.created_by, NEW.created_as, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.patient_id, OLD.catalog_version_id, OLD.performer_staff_id, OLD.starts_at, OLD.ends_at,
      OLD.channel, OLD.source, OLD.campaign, OLD.note, OLD.created_by, OLD.created_as, OLD.created_at) THEN
    RAISE EXCEPTION 'an appointment keeps its patient, service, performer, time and source' USING ERRCODE = '42501';
  END IF;
  -- T-045 (PR-83, DEC-055): held → booked; booked → confirmed; booked|confirmed → cancelled, no-show,
  -- rescheduled or arrived (T-047). A releasing state needs its reservations released first.
  IF NOT (OLD.state = 'held' AND NEW.state = 'booked' AND NEW.hold_until IS NULL
          OR OLD.state = 'held' AND NEW.state = 'held' AND OLD.hold_until > clock_timestamp() AND to_jsonb(NEW) - 'hold_until' = to_jsonb(OLD) - 'hold_until'
          OR OLD.state = 'booked' AND NEW.state = 'confirmed'
          OR OLD.state IN ('booked','confirmed') AND NEW.state IN ('cancelled','no_show','rescheduled','arrived')
          OR OLD.state = 'rescheduled' AND OLD.state_reason IS NULL AND to_jsonb(NEW) - 'state_reason' = to_jsonb(OLD) - 'state_reason'
          -- P07 (rulebook 8): a no-show marked by mistake is corrected with its DP, and comes back when the owner takes the correction back
          OR (OLD.state, NEW.state) IN (('no_show','cancelled'),('cancelled','no_show')) AND EXISTS (
               SELECT 1 FROM public.deposit_corrections c JOIN public.booking_deposits d ON d.tenant_id = c.tenant_id AND d.id = c.deposit_id
                WHERE c.tenant_id = NEW.tenant_id AND d.appointment_id = NEW.id AND c.no_show AND (c.reversed_at IS NULL) = (NEW.state = 'cancelled'))
          -- 0667 (Batalkan Kedatangan): an appointment whose arrival was cancelled returns to booked/confirmed or cancelled
          OR OLD.state = 'arrived' AND NEW.state IN ('booked','confirmed','cancelled')
             AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.patient_id = NEW.patient_id AND v.cancelled_appointment_id = NEW.id)
             AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.appointment_id = NEW.id)
             AND NOT EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = NEW.tenant_id AND j.appointment_id = NEW.id)) THEN
    RAISE EXCEPTION 'the only change to an appointment here is confirming a hold' USING ERRCODE = '42501';
  END IF;
  IF NEW.state IN ('cancelled','no_show','rescheduled') AND EXISTS (
       SELECT 1 FROM public.resource_reservations rr
        WHERE rr.tenant_id = NEW.tenant_id AND rr.branch_id = NEW.branch_id AND rr.appointment_id = NEW.id AND rr.active) THEN
    RAISE EXCEPTION 'release the reservations before leaving the schedule' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- visit_arrival_cancel (new, modelled on visit_leave 0574:9): undo an untouched same-day arrival without deleting the visit.
CREATE FUNCTION public.visit_arrival_cancel(p_visit uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.visit_actor();
  v public.visits;
  b public.branches;
  ap public.appointments;
  ref record;
  v_used boolean;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('wrong_patient','not_here','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: arrival_reason' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v FROM public.visits WHERE tenant_id = a.tenant_id AND id = p_visit FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, v.branch_id);
  IF v.cancel_reason IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_cancelled' USING ERRCODE = '55000';
  END IF;
  IF v.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_closed' USING ERRCODE = '55000';
  END IF;
  IF (v.checked_in_at AT TIME ZONE b.timezone)::date <> (clock_timestamp() AT TIME ZONE b.timezone)::date THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_day' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.visit_joined_appointments j WHERE j.tenant_id = v.tenant_id AND j.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_joined' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(ARRAY[v.intake, v.doctor, v.selection, v.consent, v.payment, v.preparation, v.treatment, v.dispensing]) s(state) WHERE s.state NOT IN ('not_started','not_needed')) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_used' USING ERRCODE = '55000';
  END IF;
  FOR ref IN
    SELECT c.relname, col.attname
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_attribute col ON col.attrelid = c.oid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND NOT c.relispartition
       AND c.relname NOT IN ('queue_tickets','visit_joined_appointments')
       AND col.attnum > 0 AND NOT col.attisdropped AND col.atttypid = 'uuid'::regtype AND col.attname LIKE '%visit_id'
       AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute t WHERE t.attrelid = c.oid AND t.attnum > 0 AND NOT t.attisdropped AND t.attname = 'tenant_id')
     ORDER BY c.relname, col.attname
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE tenant_id = $1 AND %I = $2)', ref.relname, ref.attname)
       INTO v_used USING v.tenant_id, v.id;
    IF v_used THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_used' USING ERRCODE = '55000';
    END IF;
  END LOOP;
  UPDATE public.visits
     SET closed_at = clock_timestamp(),
         closed_by = a.staff_id,
         cancel_reason = p_reason,
         cancelled_appointment_id = v.appointment_id,
         appointment_id = NULL,
         intake = CASE WHEN intake = 'not_started' THEN 'not_needed' ELSE intake END,
         doctor = CASE WHEN doctor = 'not_started' THEN 'not_needed' ELSE doctor END,
         selection = CASE WHEN selection = 'not_started' THEN 'not_needed' ELSE selection END,
         consent = CASE WHEN consent = 'not_started' THEN 'not_needed' ELSE consent END,
         payment = CASE WHEN payment = 'not_started' THEN 'not_needed' ELSE payment END,
         preparation = CASE WHEN preparation = 'not_started' THEN 'not_needed' ELSE preparation END,
         treatment = CASE WHEN treatment = 'not_started' THEN 'not_needed' ELSE treatment END,
         dispensing = CASE WHEN dispensing = 'not_started' THEN 'not_needed' ELSE dispensing END
   WHERE tenant_id = v.tenant_id AND id = v.id;
  UPDATE public.queue_tickets SET state = 'done'
   WHERE tenant_id = v.tenant_id AND visit_id = v.id AND state <> 'done';
  IF v.appointment_id IS NOT NULL THEN
    SELECT * INTO ap FROM public.appointments WHERE tenant_id = v.tenant_id AND id = v.appointment_id FOR UPDATE;
    IF FOUND THEN
      IF ap.channel = 'walk_in' AND ap.created_at > v.checked_in_at - interval '1 minute' THEN
        PERFORM public.appointment_release(ap);
        UPDATE public.appointments
           SET state = 'cancelled', cancel_cause = 'clinic', state_reason = 'Kedatangan dibatalkan',
               state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
         WHERE tenant_id = ap.tenant_id AND id = ap.id;
      ELSIF coalesce(v.appointment_was, 'booked') = 'confirmed' THEN
        UPDATE public.appointments
           SET state = 'confirmed', state_changed_at = clock_timestamp(), state_changed_by = a.staff_id
         WHERE tenant_id = ap.tenant_id AND id = ap.id;
      ELSE
        UPDATE public.appointments
           SET state = 'booked', state_changed_at = NULL, state_changed_by = NULL
         WHERE tenant_id = ap.tenant_id AND id = ap.id;
      END IF;
      PERFORM public.audit_append('settings_change', 'appointment', ap.id, 'success', 'appointment_arrival_cancelled');
    END IF;
  END IF;
  PERFORM public.visit_changed(v, 'VisitArrivalCancelled', 'visit_arrival_cancelled');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.visit_arrival_cancel(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.visit_arrival_cancel(uuid, text) TO clinic_app;--> statement-breakpoint

-- ── Row A6: exclude cancelled arrivals from readers ────────────────────────────────────────────────────────

-- branch_day_recap (on drizzle/0508_day_recap_handover.sql:211)
CREATE OR REPLACE FUNCTION public.branch_day_recap(p_branch uuid, p_day date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.kasir_reader(p_branch);
  b public.branches;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_day date;
  v_lo timestamptz;
  v_hi timestamptz;
  v_blind boolean;
  v_target bigint;
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  v_today := (v_now AT TIME ZONE b.timezone)::date;
  v_day := coalesce(p_day, v_today);
  -- the desk sends the recap of today or of the days just behind it; the past belongs to the reports
  IF v_day > v_today OR a.role = 'fo_cashier' AND v_day < v_today - 7 OR v_day < v_today - 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: day' USING ERRCODE = '22023';
  END IF;
  v_lo := v_day::timestamp AT TIME ZONE b.timezone;
  v_hi := (v_day + 1)::timestamp AT TIME ZONE b.timezone;
  v_blind := a.role IN ('manager','fo_cashier') AND EXISTS (SELECT 1 FROM public.cash_shifts s WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.state = 'open' AND s.opened_at < v_hi);
  SELECT t.amount INTO v_target FROM public.branch_targets t WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id AND t.month = to_char(v_day, 'YYYY-MM') AND t.state = 'active';
  RETURN (
    WITH k1 AS MATERIALIZED (SELECT f.dim, f.amount FROM public.kpi_k1_facts(a.tenant_id, v_day, v_day) f WHERE f.branch_id = a.branch_id),
         k2 AS MATERIALIZED (SELECT f.dim, f.amount FROM public.kpi_k2_facts(a.tenant_id, v_day, v_day) f WHERE f.branch_id = a.branch_id),
         pay AS MATERIALIZED (SELECT y.id, y.method, y.amount, y.receipt_id, y.invoice_id FROM public.payments_now y WHERE y.tenant_id = a.tenant_id AND y.branch_id = a.branch_id AND y.received_at >= v_lo AND y.received_at < v_hi AND NOT y.is_simulated),
         ex AS MATERIALIZED (SELECT e.id, e.performer_staff_id, public.package_plan_service(e.tenant_id, e.plan_item_id) AS item FROM public.treatment_executions e
                WHERE e.tenant_id = a.tenant_id AND e.branch_id = a.branch_id AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi),
         hand AS MATERIALIZED (SELECT d.quantity, si.catalog_item_id AS item, public.item_is_medicine(d.tenant_id, si.catalog_item_id) AS medicine FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'handed' AND d.handed_at >= v_lo AND d.handed_at < v_hi),
         came AS MATERIALIZED (SELECT v.id, v.checked_in_at, public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)) AS who FROM public.visits v
                WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.cancel_reason IS NULL AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi),
         sh AS (SELECT s.*, st.display_name AS cashier, (SELECT c.counted_cash - c.expected_cash FROM public.cash_shift_counts c WHERE c.tenant_id = s.tenant_id AND c.shift_id = s.id ORDER BY c.seq DESC LIMIT 1) AS variance
                  FROM public.cash_shifts s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.cashier_id
                 WHERE s.tenant_id = a.tenant_id AND s.branch_id = a.branch_id AND s.opened_at < v_hi AND (s.closed_at IS NULL OR s.closed_at >= v_lo) AND (s.state = 'open' OR s.opened_at >= v_lo OR s.closed_at < v_hi)),
         sold AS (SELECT CASE f.kind WHEN 'invoice' THEN f.amount ELSE -f.amount END AS amount, f.day FROM public.report_sale_facts_between(a.tenant_id, date_trunc('month', v_day)::date, v_day) f WHERE f.branch_id = a.branch_id)
    SELECT jsonb_build_object('branch', jsonb_build_object('id', b.id, 'name', b.name), 'day', v_day, 'today', v_day = v_today, 'as_of', v_now, 'timezone', b.timezone, 'role', a.role, 'blind', v_blind,
      'money', coalesce((SELECT jsonb_agg(jsonb_build_object('method', m.dim, 'n', m.n, 'amount', CASE WHEN NOT (v_blind AND m.dim = 'cash') THEN m.amount END) ORDER BY m.dim)
                           FROM (SELECT k1.dim, count(*) FILTER (WHERE k1.amount > 0) - count(*) FILTER (WHERE k1.amount < 0) AS n, sum(k1.amount) AS amount FROM k1 WHERE k1.dim NOT IN ('cash_refund','dp_refund') GROUP BY k1.dim) m), '[]'::jsonb),
      'refunds', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(-k1.amount), 0) FROM k1 WHERE k1.dim IN ('cash_refund','dp_refund')) END,
      'received', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(k1.amount), 0) FROM k1) END,
      -- part of the money received that is no sale: put into Saldo, or a DP for a booking
      'top_ups', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(pay.amount), 0) FROM pay WHERE pay.method <> 'balance' AND EXISTS (SELECT 1 FROM public.payment_allocations x WHERE x.tenant_id = a.tenant_id AND x.payment_id = pay.id AND x.top_up_id IS NOT NULL)) END,
      'deposits_in', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(pay.amount), 0) FROM pay WHERE pay.method <> 'balance' AND EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.receipt_id = pay.receipt_id)) END,
      'balance_used', (SELECT coalesce(sum(pay.amount), 0) FROM pay WHERE pay.method = 'balance'),
      'deposits_used', (SELECT coalesce(sum(d.amount), 0) FROM public.booking_deposits d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'applied' AND d.decided_at >= v_lo AND d.decided_at < v_hi),
      'sales', CASE WHEN NOT v_blind THEN (SELECT coalesce(sum(sold.amount), 0) FROM sold WHERE sold.day = v_day) END,
      'delivered', (SELECT coalesce(sum(k2.amount), 0) FROM k2),
      'patients', (SELECT jsonb_build_object('new', count(*) FILTER (WHERE f.first), 'returning', count(*) FILTER (WHERE NOT f.first))
                     FROM (SELECT NOT EXISTS (SELECT 1 FROM public.visits o WHERE o.tenant_id = a.tenant_id AND o.cancel_reason IS NULL AND o.patient_id = ANY (came.who) AND (o.checked_in_at, o.id) < (came.checked_in_at, came.id)) AS first FROM came) f),
      'no_show', (SELECT count(*) FROM public.appointments p WHERE p.tenant_id = a.tenant_id AND p.branch_id = a.branch_id AND p.starts_at >= v_lo AND p.starts_at < v_hi AND p.state = 'no_show'),
      'late_cancel', (SELECT count(*) FROM public.appointments p WHERE p.tenant_id = a.tenant_id AND p.branch_id = a.branch_id AND p.starts_at >= v_lo AND p.starts_at < v_hi AND p.state = 'cancelled' AND p.cancel_cause IS NULL
                         AND p.state_changed_at > p.starts_at - interval '24 hours'
                         AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = p.tenant_id AND d.appointment_id = p.id AND d.decision_code = 'visited_not_served')),
      'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'n', t.n) ORDER BY t.n DESC, t.name) FROM (
                         SELECT cv.name, count(*) AS n FROM ex JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.item_id = ex.item AND cv.state = 'active' GROUP BY cv.name) t), '[]'::jsonb),
      'treatments_done', (SELECT count(*) FROM ex),
      'products', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'n', t.n) ORDER BY t.n DESC, t.name) FROM (
                         SELECT cv.name, trim_scale(sum(hand.quantity)) AS n FROM hand JOIN public.catalog_versions cv ON cv.tenant_id = a.tenant_id AND cv.item_id = hand.item AND cv.state = 'active' WHERE NOT hand.medicine GROUP BY cv.name) t), '[]'::jsonb),
      'medicines_handed', (SELECT count(*) FROM hand WHERE hand.medicine),
      'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('name', t.name, 'role', t.role, 'n', t.n) ORDER BY t.role, t.n DESC, t.name) FROM (
                         SELECT st.display_name AS name, coalesce((SELECT min(r.role) FROM public.staff_roles r WHERE r.tenant_id = st.tenant_id AND r.staff_id = st.id AND r.role IN ('doctor','therapist','nurse')), 'nurse') AS role, count(*) AS n
                           FROM ex JOIN public.staff st ON st.tenant_id = a.tenant_id AND st.id = ex.performer_staff_id GROUP BY st.id, st.tenant_id, st.display_name) t), '[]'::jsonb),
      'open_bills', (SELECT jsonb_build_object('n', count(*), 'total', coalesce(sum(o.left), 0)) FROM (SELECT public.kasir_outstanding(i.tenant_id, i.id) AS left FROM public.invoices i
                       WHERE i.tenant_id = a.tenant_id AND i.branch_id = a.branch_id AND i.state = 'issued') o WHERE o.left > 0),
      'visits_inside', (SELECT count(*) FROM came JOIN public.visits v ON v.tenant_id = a.tenant_id AND v.id = came.id WHERE v.closed_at IS NULL),
      'target', CASE WHEN v_target IS NOT NULL AND a.role <> 'fo_cashier' AND NOT v_blind THEN jsonb_build_object('amount', v_target, 'reached', (SELECT coalesce(sum(sold.amount), 0) FROM sold)) END,
      'shifts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', sh.id, 'cashier', sh.cashier, 'state', sh.state, 'opened_at', sh.opened_at, 'closed_at', sh.closed_at,
                                  'variance', CASE WHEN sh.state <> 'open' AND (a.role <> 'fo_cashier' OR sh.cashier_id = a.staff_id) THEN sh.variance END) ORDER BY sh.opened_at, sh.id) FROM sh), '[]'::jsonb)));
END
$$;--> statement-breakpoint

-- campaign_members (on drizzle/0243_promo_rules.sql:908)
CREATE OR REPLACE FUNCTION public.campaign_members(p_tenant uuid, p_rules jsonb, p_today date) RETURNS SETOF uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT pt.id FROM public.patients pt
   WHERE pt.tenant_id = p_tenant
     AND public.patient_canonical(p_tenant, pt.id) = pt.id
     AND public.promo_allowed(p_tenant, pt.id)
     AND (NOT p_rules ? 'branch_id' OR pt.registered_branch_id = (p_rules ->> 'branch_id')::uuid)
     AND (NOT p_rules ? 'birthday_month' OR extract(month FROM pt.birth_date) = (p_rules ->> 'birthday_month')::integer)
     AND (NOT p_rules ? 'sex' OR pt.sex = p_rules ->> 'sex')
     AND (NOT p_rules ? 'age_min' OR extract(year FROM age(p_today, pt.birth_date)) >= (p_rules ->> 'age_min')::integer)
     AND (NOT p_rules ? 'age_max' OR extract(year FROM age(p_today, pt.birth_date)) <= (p_rules ->> 'age_max')::integer)
     AND (NOT p_rules ? 'visit_within_days' OR EXISTS (
            SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.patient_id = ANY (public.patient_cluster(p_tenant, pt.id))
               AND v.checked_in_at >= (p_today - (p_rules ->> 'visit_within_days')::integer)::timestamp AT TIME ZONE 'Asia/Jakarta'))
     AND (NOT p_rules ? 'no_visit_within_days' OR NOT EXISTS (
            SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.patient_id = ANY (public.patient_cluster(p_tenant, pt.id))
               AND v.checked_in_at >= (p_today - (p_rules ->> 'no_visit_within_days')::integer)::timestamp AT TIME ZONE 'Asia/Jakarta'))
$$;--> statement-breakpoint

-- commission_accrue_line (on drizzle/0255_commission_earned.sql:1286)
CREATE OR REPLACE FUNCTION public.commission_accrue_line(p_tenant uuid, p_line uuid, p_fact_kind text, p_fact uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  sa public.commission_sale_attributions;
  v_basis bigint;
  v_registrar uuid;
  v_contribution uuid;
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  IF i.id IS NULL OR i.state <> 'issued' THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.receivable_lines rl JOIN public.write_offs w ON w.tenant_id = rl.tenant_id AND w.receivable_id = rl.receivable_id
              WHERE rl.tenant_id = p_tenant AND rl.invoice_line_id = p_line) THEN
    RETURN; -- BILL-23: no commission on a written-off item
  END IF;
  IF EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND (d.id = l.dispensing_id OR d.invoice_line_id = l.id) AND d.prescription_item_id IS NOT NULL) THEN
    RETURN; -- P03: provisional until the responsible doctor and a lawyer confirm; to pay it, take this check out in a new migration
  END IF;
  IF i.issued_at >= public.commission_earned_from() THEN -- 0255
    PERFORM public.commission_line_earn(p_tenant, p_line, p_fact_kind, p_fact);
    RETURN;
  END IF;
  v_basis := public.commission_line_basis(p_tenant, p_line);
  SELECT * INTO sa FROM public.commission_sale_attributions x WHERE x.tenant_id = p_tenant AND x.invoice_id = i.id AND x.state = 'active';
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.closing_bc_staff_id, 'closing_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, sa.guiding_bc_staff_id, 'guiding_bc', 'invoice_line', l.id, l.id, i.issued_at);
  PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  IF i.visit_id IS NOT NULL AND i.patient_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.id <> i.visit_id
          AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id)))
          AND v.checked_in_at < (SELECT v2.checked_in_at FROM public.visits v2 WHERE v2.tenant_id = p_tenant AND v2.id = i.visit_id)) THEN
    SELECT p.created_by INTO v_registrar FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = public.patient_canonical(p_tenant, i.patient_id);
    v_contribution := public.commission_contribution(p_tenant, i.sold_branch_id, v_registrar, 'new_patient', 'invoice_line', l.id, l.id, i.issued_at);
    PERFORM public.commission_accrue_percent(p_tenant, v_contribution, v_basis, p_fact_kind, p_fact);
  END IF;
END
$function$;--> statement-breakpoint

-- commission_new_patient_staff (on drizzle/0255_commission_earned.sql:219)
CREATE OR REPLACE FUNCTION public.commission_new_patient_staff(p_tenant uuid, p_invoice uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (SELECT p.created_by FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (k.ids) ORDER BY p.created_at, p.id LIMIT 1)
    FROM public.invoices i JOIN public.visits w ON w.tenant_id = i.tenant_id AND w.id = i.visit_id
    CROSS JOIN LATERAL (SELECT public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)) AS ids) k
   WHERE i.tenant_id = p_tenant AND i.id = p_invoice AND i.patient_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = i.tenant_id AND v.cancel_reason IS NULL AND v.id <> w.id AND v.patient_id = ANY (k.ids) AND v.checked_in_at < w.checked_in_at)
     AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = i.tenant_id AND p.id = ANY (k.ids) AND p.opening_batch_id IS NOT NULL)
$$;--> statement-breakpoint

-- growth_counts (on drizzle/0377_patient_sources.sql:192)
CREATE OR REPLACE FUNCTION public.growth_counts(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','marketing'], p_branch);
  v_lo timestamptz;
  v_hi timestamptz;
  v_new jsonb;
  v_camp jsonb;
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC'; -- as dashboard_kpi: an index range; the exact local day decides below
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  -- new = the first visit in the clinic, branch and day of that visit (K10)
  WITH p AS MATERIALIZED (SELECT DISTINCT public.patient_canonical(a.tenant_id, y.patient_id) AS cp FROM public.visits y
                WHERE y.tenant_id = a.tenant_id AND y.cancel_reason IS NULL AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi),
       f AS (SELECT p.cp, v.branch_id, public.tax_local_date(a.tenant_id, v.checked_in_at, v.branch_id) AS day FROM p CROSS JOIN LATERAL (
               SELECT x.branch_id, x.checked_in_at FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.cancel_reason IS NULL AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p.cp)) ORDER BY x.checked_in_at, x.id LIMIT 1) v),
       n AS (SELECT (SELECT s.source FROM public.patient_source_now(a.tenant_id, f.cp) s) AS source FROM f WHERE f.day BETWEEN p_from AND p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id))
  SELECT coalesce(jsonb_agg(jsonb_build_object('source', g.source, 'patients', g.c) ORDER BY (g.source IS NULL), g.c DESC, g.source), '[]'::jsonb) INTO v_new
    FROM (SELECT n.source, count(*) AS c FROM n GROUP BY n.source) g;
  -- one row per campaign over the leads that came in on the period (K13). Penjualan: the sales of their patients from the lead on, up to now, without VAT and
  -- after refunds (report_sale_facts); an invoice counts for the latest lead before it, so never for two campaigns.
  WITH l AS MATERIALIZED (SELECT x.id, x.campaign_id, x.booked_at, x.arrived_at, x.converted_at, public.patient_canonical(a.tenant_id, x.patient_id) AS cp FROM public.leads x
                WHERE x.tenant_id = a.tenant_id AND x.created_at >= v_lo AND x.created_at < v_hi AND public.tax_local_date(a.tenant_id, x.created_at, x.branch_id) BETWEEN p_from AND p_to
                  AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)),
       s AS MATERIALIZED (SELECT i.id, i.issued_at, public.patient_canonical(a.tenant_id, i.patient_id) AS cp, z.amount
               FROM (SELECT t.invoice_id, sum(CASE WHEN t.kind = 'invoice' THEN t.amount ELSE -t.amount END)::bigint AS amount FROM public.report_sale_facts(a.tenant_id) t
                      WHERE t.patient_id IN (SELECT l.cp FROM l) GROUP BY t.invoice_id) z
               JOIN public.invoices i ON i.tenant_id = a.tenant_id AND i.id = z.invoice_id AND i.state = 'issued'),
       o AS (SELECT s.amount, (SELECT y.id FROM public.leads y WHERE y.tenant_id = a.tenant_id AND y.patient_id = ANY (public.patient_cluster(a.tenant_id, s.cp)) AND y.created_at <= s.issued_at
                                ORDER BY y.created_at DESC, y.id DESC LIMIT 1) AS lead_id FROM s),
       m AS (SELECT o.lead_id, sum(o.amount)::bigint AS amount FROM o GROUP BY o.lead_id)
  SELECT coalesce(jsonb_agg(jsonb_build_object('campaign_id', g.campaign_id, 'name', c.name, 'channel', c.channel, 'lead', g.lead, 'booked', g.booked, 'arrived', g.arrived, 'paid', g.paid, 'sales', g.sales)
                            ORDER BY (g.campaign_id IS NULL), g.lead DESC, c.name), '[]'::jsonb) INTO v_camp
    FROM (SELECT l.campaign_id, count(*) AS lead, count(l.booked_at) AS booked, count(l.arrived_at) AS arrived, count(l.converted_at) AS paid, coalesce(sum(m.amount), 0)::bigint AS sales
            FROM l LEFT JOIN m ON m.lead_id = l.id GROUP BY l.campaign_id) g
    LEFT JOIN public.campaigns c ON c.tenant_id = a.tenant_id AND c.id = g.campaign_id;
  RETURN jsonb_build_object('new_patients', v_new, 'campaigns', v_camp);
END
$$;--> statement-breakpoint

-- dashboard_home (on drizzle/0470_expense_debt_and_checks.sql:137)
CREATE OR REPLACE FUNCTION public.dashboard_home(p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['facility_head','marketing','pharmacist','purchasing','auditor','owner'], p_branch);
  t uuid := a.tenant_id;
  bid uuid := a.branch_id;
  v_now timestamptz := clock_timestamp();
  v_today date := public.tax_local_date(a.tenant_id, v_now, a.branch_id);
  v_month date := date_trunc('month', v_today)::date;
  v_k13 jsonb;
  v_k14 jsonb;
BEGIN
  IF a.role = 'facility_head' THEN
    RETURN jsonb_build_object('home', 'klinis', 'branch_id', bid, 'today', v_today,
      'complaints_open', (SELECT count(*) FROM public.complaint_tasks c WHERE c.tenant_id = t AND c.branch_id = bid AND c.kind = 'klinis' AND c.state <> 'resolved'),
      'corrections_pending', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'requested_at', r.requested_at, 'requested_by', s.display_name) ORDER BY r.requested_at)
          FROM public.record_corrections r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.requested_by
         WHERE r.tenant_id = t AND r.branch_id = bid AND r.state = 'pending'), '[]'::jsonb),
      -- verified STR/SIP of staff of this branch expiring within 60 days (the 0068 alert thresholds 60/30/7)
      'credentials_expiring', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'staff', s.display_name, 'kind', c.kind, 'expires_on', c.expires_on) ORDER BY c.expires_on, c.id)
          FROM public.staff_credentials c JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.staff_id
         WHERE c.tenant_id = t AND c.state = 'verified' AND c.expires_on IS NOT NULL AND c.expires_on <= v_today + 60 AND public.credential_holder_ok(c.tenant_id, c.staff_id, c.branch_id)
           -- r3 (review 3ba1bf52 F1; 0068 credential_readable): a branch permit (SIP/SIPP/SIPA) of THIS branch only; a branch-independent STR when
           -- its holder holds a clinical role at this branch
           AND (c.branch_id = bid
                OR c.branch_id IS NULL AND EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = c.tenant_id AND sb.staff_id = c.staff_id AND sb.branch_id = bid
                                                     AND sb.role IN ('doctor','nurse','therapist','pharmacist','facility_head')))), '[]'::jsonb),
      'satusehat_rejected', (SELECT count(*) FROM public.satusehat_links l WHERE l.tenant_id = t AND l.branch_id = bid AND l.status IN ('failed','exception')),
      'incidents_open', (SELECT count(*) FROM public.clinical_incidents i WHERE i.tenant_id = t AND i.branch_id = bid AND i.state <> 'closed'));
  ELSIF a.role = 'marketing' THEN
    -- r3 (review 3ba1bf52 F5; 19 :40, UX-60): source (K13) and response (K14) for the stated month-to-date window, read through
    -- dashboard_kpi itself (same actor, same branch view) so the home never diverges from the KPI
    v_k13 := public.dashboard_kpi('k13', v_month, v_today, bid, false);
    v_k14 := public.dashboard_kpi('k14', v_month, v_today, bid, false);
    RETURN jsonb_build_object('home', 'marketing', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'window', jsonb_build_object('from', v_month, 'to', v_today),
      'k13', jsonb_build_object('lead', coalesce((v_k13 -> 'by_dim' ->> 'lead')::bigint, 0), 'booked', coalesce((v_k13 -> 'by_dim' ->> 'booked')::bigint, 0),
                                'arrived', coalesce((v_k13 -> 'by_dim' ->> 'arrived')::bigint, 0), 'paid', coalesce((v_k13 -> 'by_dim' ->> 'paid')::bigint, 0),
                                'by_source', v_k13 -> 'by_grp1'),
      'k14', v_k14 -> 'extra',
      'leads_by_stage', coalesce((SELECT jsonb_object_agg(x.stage, x.n) FROM (SELECT l.stage, count(*) n FROM public.leads l
          WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) GROUP BY l.stage) x), '{}'::jsonb),
      -- promo code performance this month: uses and discount value per code (K25 itself is T-116)
      'promo_this_month', coalesce((SELECT jsonb_agg(jsonb_build_object('code', x.code, 'uses', x.n, 'discount', x.d) ORDER BY x.code) FROM (
          SELECT c.code, count(*) n, sum(u.discount)::bigint d FROM public.promo_usages u JOIN public.promo_codes c ON c.tenant_id = u.tenant_id AND c.id = u.promo_id
           WHERE u.tenant_id = t AND u.state = 'consumed' AND (bid IS NULL OR u.branch_id = bid)
             AND public.tax_local_date(t, u.consumed_at, u.branch_id) >= v_month GROUP BY c.code) x), '[]'::jsonb),
      -- dormant: canonical patients whose last visit is older than the SET-22 dormant days but within 12 months (K21's population)
      'dormant_patients', (SELECT count(*) FROM (SELECT public.patient_canonical(t, v.patient_id) cp, max(v.checked_in_at) last_at
          FROM public.visits v WHERE v.tenant_id = t AND v.cancel_reason IS NULL AND (bid IS NULL OR v.branch_id = bid) GROUP BY 1) x
         WHERE x.last_at < v_now - make_interval(days => coalesce((public.setting_value_at('SET-22', NULL, v_now) ->> 'tidak_datang')::integer, 90))
           AND x.last_at >= v_now - interval '12 months'),
      'surveys_this_month', (SELECT jsonb_build_object('count', count(*), 'average', round(avg(s.score), 2), 'low', count(*) FILTER (WHERE s.score <= 2))
          FROM public.surveys s WHERE s.tenant_id = t AND (bid IS NULL OR s.branch_id = bid) AND public.tax_local_date(t, s.recorded_at, s.branch_id) >= v_month));
  ELSIF a.role = 'pharmacist' THEN
    RETURN jsonb_build_object('home', 'apotek', 'branch_id', bid, 'today', v_today,
      'to_prepare', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'queued'),
      'to_hand_over', (SELECT count(*) FROM public.dispensings d WHERE d.tenant_id = t AND d.branch_id = bid AND d.state = 'prepared'),
      -- 0212: material returns waiting for the pharmacist: the rows of material_return_list (0199)
      'returns_waiting', (SELECT count(*) FROM public.material_returns m WHERE m.tenant_id = t AND m.branch_id = bid AND m.state = 'pending'),
      'near_expiry', (SELECT count(*) FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0
                        AND public.stock_unfit_reason(b, v_now) IS NULL
                        AND b.expiry <= v_today + public.stock_expiry_days(t, bid, v_now)),
      -- opened vials still open: lapsed (use-by passed) and due within 24 hours
      'vials_lapsed', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open' AND v.use_by <= v_now),
      'vials_due_24h', (SELECT count(*) FROM public.opened_vials v WHERE v.tenant_id = t AND v.branch_id = bid AND v.state = 'open'
                          AND v.use_by > v_now AND v.use_by <= v_now + interval '24 hours'),
      'po_received_today', (SELECT count(*) FROM public.goods_receipts g WHERE g.tenant_id = t AND g.branch_id = bid AND public.tax_local_date(t, g.received_at, g.branch_id) = v_today
          AND NOT public.goods_receipt_reversed(g.tenant_id, 'goods_receipt', g.id)),
      'batches_held', (SELECT jsonb_build_object('quarantined', count(*) FILTER (WHERE b.state IN ('quarantined','temperature_excursion')), 'recalled', count(*) FILTER (WHERE b.state = 'recalled'))
          FROM public.stock_batches b WHERE b.tenant_id = t AND b.branch_id = bid AND b.quantity > 0 AND b.state <> 'active'));
  ELSIF a.role = 'purchasing' THEN
    RETURN jsonb_build_object('home', 'pembelian', 'branch_id', bid, 'today', v_today,
      'below_min_by_branch', coalesce((SELECT jsonb_object_agg(x.branch_id, x.n) FROM (
          SELECT l.branch_id, count(*) n FROM public.stock_levels l
           WHERE l.tenant_id = t AND (bid IS NULL OR l.branch_id = bid) AND l.min_qty IS NOT NULL
             AND coalesce((SELECT sum(public.stock_fit_qty(b, v_now)) FROM public.stock_batches b
                            WHERE b.tenant_id = l.tenant_id AND b.branch_id = l.branch_id AND b.item_id = l.item_id), 0) < l.min_qty
           GROUP BY l.branch_id) x), '{}'::jsonb),
      'po_open', (SELECT count(*) FROM public.purchase_orders p WHERE p.tenant_id = t AND (bid IS NULL OR p.branch_id = bid) AND p.state IN ('sent','partially_received')),
      -- open supplier invoices due within 7 days (or overdue): count and outstanding
      'payables_due', (SELECT jsonb_build_object('count', count(*), 'outstanding', coalesce(sum(i.total - i.paid_amount - i.credited_amount), 0)::bigint)
          FROM public.supplier_invoices i WHERE i.tenant_id = t AND (bid IS NULL OR i.branch_id = bid) AND i.state = 'open' AND (i.kind = 'purchase' OR public.expense_readable(i.tenant_id, i.branch_id))
           AND public.payables_date(i.due_date) <= v_today + 7));
  ELSE -- auditor, owner: Ringkasan Audit for this month (Panel 2: existing facts only, no score or table)
    RETURN jsonb_build_object('home', 'audit', 'branch_id', bid, 'today', v_today, 'month_from', v_month,
      'manual_discounts', (SELECT jsonb_build_object('count', count(*), 'discount', coalesce(sum(l.discount), 0)::bigint)
          FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state IN ('issued','void')
         WHERE l.tenant_id = t AND l.discount_kind = 'manual' AND (bid IS NULL OR l.branch_id = bid) AND public.tax_local_date(t, i.issued_at, i.branch_id) >= v_month),
      'voids', (SELECT jsonb_build_object('count', count(*)) FROM public.invoices i
         WHERE i.tenant_id = t AND i.state = 'void' AND (bid IS NULL OR i.branch_id = bid) AND public.tax_local_date(t, i.voided_at, i.branch_id) >= v_month),
      -- the latest count of each shift counted this month with a difference
      'cash_variance', (SELECT jsonb_build_object('count', count(*), 'absolute', coalesce(sum(abs(x.counted_cash - x.expected_cash)), 0)::bigint) FROM (
          SELECT DISTINCT ON (c.shift_id) c.* FROM public.cash_shift_counts c WHERE c.tenant_id = t AND (bid IS NULL OR c.branch_id = bid)
             AND public.tax_local_date(t, c.counted_at, c.branch_id) >= v_month ORDER BY c.shift_id, c.seq DESC) x WHERE x.counted_cash <> x.expected_cash),
      'stock_variance', (SELECT jsonb_build_object('counts', count(DISTINCT c.id), 'lines', count(*)) FROM public.stock_count_lines x
          JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
         WHERE x.tenant_id = t AND (bid IS NULL OR x.branch_id = bid) AND c.state IN ('pending_approval','applied') AND x.counted_qty IS NOT NULL
           AND x.counted_qty <> x.system_qty AND public.tax_local_date(t, coalesce(c.closed_at, c.submitted_at), c.branch_id) >= v_month),
      'write_offs', (SELECT jsonb_build_object('count', count(*), 'amount', coalesce(sum(w.amount), 0)::bigint) FROM public.write_offs w
         WHERE w.tenant_id = t AND (bid IS NULL OR w.branch_id = bid) AND public.tax_local_date(t, w.created_at, w.branch_id) >= v_month));
  END IF;
END
$$;--> statement-breakpoint

-- dashboard_kpi (on drizzle/0658_prepaid_expiry_speed.sql:4)
CREATE OR REPLACE FUNCTION public.dashboard_kpi(p_kpi text, p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid, p_detail boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET jit TO 'off'
AS $function$
DECLARE
  -- 07 "Dashboards": owner, admin pusat, manager (own branch), finance full; auditor read; marketing K13; purchasing and pharmacist K18;
  -- central CS K13 (PR-33e). K5 keeps the sub-ledger readers' roles (owner, finance, auditor).
  v_roles text[] := CASE p_kpi
    WHEN 'k5' THEN ARRAY['owner','finance','auditor']
    WHEN 'k13' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k14' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','central_cs','marketing']
    WHEN 'k18' THEN ARRAY['owner','admin_pusat','manager','finance','auditor','purchasing','pharmacist']
    ELSE ARRAY['owner','admin_pusat','manager','finance','auditor'] END;
  a record;
  t uuid;
  v_now timestamptz := clock_timestamp();
  v_extra jsonb;
  v_lo timestamptz;
  v_hi timestamptz;
BEGIN
  IF p_kpi IS NULL OR p_kpi NOT IN ('k1','k2','k3','k4','k5','k6','k7','k8','k9','k10','k11','k12','k13','k14','k15','k16','k17','k18') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kpi' USING ERRCODE = '22023';
  END IF;
  a := public.dashboard_actor(v_roles, p_branch);
  t := a.tenant_id;
  PERFORM public.subledger_period_ok(p_from, p_to);
  -- every instant whose local day can be in [p_from, p_to] in any time zone (0186, kpi_k2_facts): an index range; the exact local day decides below
  v_lo := (p_from - 1)::timestamp AT TIME ZONE 'UTC';
  v_hi := (p_to + 2)::timestamp AT TIME ZONE 'UTC';
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.dash_f (branch_id uuid, day date, dim text, amount bigint, money boolean, source_kind text, source_id uuid,
                                                  grp1 text, grp2 text, refs jsonb) ON COMMIT DROP;
  TRUNCATE pg_temp.dash_f;

  -- K1 Uang masuk: payments received (not simulated, not balance usage) − cash refunds (the cash entry of a paid refund, a refunded DP);
  -- by payment / refund local date, branch where paid
  IF p_kpi = 'k1' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k1_facts(t, p_from, p_to) f;
  END IF;

  -- K2 Layanan selesai (and the K2 part of K7): the delivered net value the sub-ledger already derives at performance (a counted single
  -- treatment's line, a handed product's line, a charged consultation fee; T-104) + redeemed package sessions at their VAT-exclusive
  -- allocated value (BILL-7), by performance local date, executing branch.
  -- 0186: only the performances of [p_from, p_to] are read (subledger_performance).
  IF p_kpi IN ('k2','k7') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, f.dim, f.amount, true, f.source_kind, f.source_id, NULL, NULL FROM public.kpi_k2_facts(t, p_from, p_to) f;
  END IF;

  -- K3 Penjualan: lines of issued invoices after discount, excl. VAT (frozen at issue), by issue local date, selling branch; − the cancelled
  -- unpaid package remainder (net share) in the month of the close; − refunded sale value (net of reversed VAT) in the month of the refund.
  -- A voided invoice is excluded entirely.
  IF p_kpi = 'k3' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, (i.issued_at AT TIME ZONE b.timezone)::date, CASE WHEN pk.id IS NULL THEN 'line' ELSE 'package' END,
           l.line_total - l.vat_amount, true, 'invoice_line', l.id, NULL, NULL
      FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
      JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
      LEFT JOIN public.packages pk ON pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id
     WHERE l.tenant_id = t AND i.issued_at >= v_lo AND i.issued_at < v_hi
    UNION ALL
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'cancelled_remainder',
           -((pk.remainder_cancelled * (l.line_total - l.vat_amount)) / l.line_total), true, 'package', pk.id, NULL, NULL
      FROM public.packages pk JOIN public.invoice_lines l ON l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE pk.tenant_id = t AND pk.remainder_cancelled > 0 AND l.line_total > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi
    UNION ALL
    -- 0313: the unpaid part of an item taken off a bill, by the day it was taken off, as in report_sale_facts (its paid part is the refund below)
    SELECT l.branch_id, public.tax_local_date(t, k.taken_at, l.branch_id), 'cancelled_remainder',
           -((k.cancelled_amount * (l.line_total - l.vat_amount)) / l.line_total), true, 'invoice_line_take_off', k.id, NULL, NULL
      FROM public.invoice_line_take_offs k JOIN public.invoice_lines l ON l.tenant_id = k.tenant_id AND l.id = k.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE k.tenant_id = t AND k.cancelled_amount > 0 AND l.line_total > 0 AND k.taken_at >= v_lo AND k.taken_at < v_hi
    UNION ALL
    SELECT l.branch_id, public.tax_local_date(t, r.paid_at, l.branch_id), 'refund', -(r.amount - r.vat_reversed), true, 'refund', r.id, NULL, NULL
      FROM public.refunds r JOIN public.invoice_lines l ON l.tenant_id = r.tenant_id AND l.id = r.invoice_line_id
      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
     WHERE r.tenant_id = t AND r.state = 'paid' AND r.paid_at >= v_lo AND r.paid_at < v_hi;
  END IF;

  -- K4 Piutang at p_to (Panel 2 decision 1 (b)): open patient receivables (amount − collections − write-offs up to p_to), aged from
  -- the oldest bill they hold (0235, LEDGER-33; an opening balance from its own date; receivables.created_at for a p_to before kpi_definition_since); plus the unpaid part of lines on issued invoices of visits closed by p_to, aged from invoices.issued_at.
  -- Unpaid package remainders and in-progress visits are excluded. dim = aging bucket (0-30, 31-60, 61-90, >90 days at p_to); branch of the
  -- invoice / receivable. r3 (review 3ba1bf52 F2; Sol 2026-11-20): every subtraction is a DATED fact up to p_to, so a later fact never
  -- changes an earlier report — real allocations (created_at), applied deposits (decided_at), conversions (the receivable's created_at), and
  -- a cancellation by its writer's dated fact. One writer of a closed visit line's cancelled_amount (0121 interrupted_to_balance,
  -- addition branch) posts balance_entries 'from_interrupted_treatment' with source = the execution of the line's plan item on this visit;
  -- its created_at dates the cancellation (package_close_do cancels a package line or a substitution difference line, neither a visit line).
  -- 0252: Batalkan Item (invoice_line_take_off) is the second writer; each take-off is dated by its own taken_at, several may stand on one line.
  -- A cancelled_amount no dated fact explains is never valued: K4 is then incomplete (no total, no aging; extra.undated_cancellations).
  IF p_kpi = 'k4' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH lc AS MATERIALIZED (
      SELECT l.id AS line_id, l.cancelled_amount,
             (SELECT min(b.created_at) FROM public.treatment_executions e
                JOIN public.balance_entries b ON b.tenant_id = e.tenant_id AND b.kind = 'from_interrupted_treatment' AND b.source_kind = 'treatment_execution' AND b.source_id = e.id
               WHERE e.tenant_id = l.tenant_id AND e.visit_id = i.visit_id AND e.plan_item_id = l.plan_item_id) AS cancelled_at
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
       WHERE l.tenant_id = t AND l.cancelled_amount > 0 AND l.plan_item_id IS NOT NULL AND i.visit_id IS NOT NULL),
    -- 0187: `at <= p_to` in a branch is `at` before the end of p_to there; each subtraction is summed once per line / receivable
    bt AS (SELECT b.id, b.timezone AS tz, (p_to + 1)::timestamp AT TIME ZONE b.timezone AS till FROM public.branches b WHERE b.tenant_id = t),
    tk AS MATERIALIZED (SELECT k.invoice_line_id AS id, sum(k.cancelled_amount) AS s, coalesce(sum(k.cancelled_amount) FILTER (WHERE k.taken_at < b.till), 0) AS till
             FROM public.invoice_line_take_offs k JOIN bt b ON b.id = k.branch_id WHERE k.tenant_id = t GROUP BY 1),
    rv AS MATERIALIZED (SELECT r.id, r.branch_id, r.created_at, r.amount, b.tz,
                  CASE WHEN p_to >= public.kpi_definition_since('k4') THEN
                    CASE WHEN r.is_opening THEN (SELECT min(f.effective_date) FROM public.import_opening_facts f WHERE f.tenant_id = r.tenant_id AND f.entity_id = r.id)
                         ELSE (SELECT min((i.issued_at AT TIME ZONE b.tz)::date) FROM public.receivable_lines rl JOIN public.invoice_lines il ON il.tenant_id = rl.tenant_id AND il.id = rl.invoice_line_id
                                 JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id WHERE rl.tenant_id = r.tenant_id AND rl.receivable_id = r.id) END END AS billed
             FROM public.receivables r JOIN bt b ON b.id = r.branch_id WHERE r.tenant_id = t AND r.created_at < b.till AND r.state <> 'opening_reversed'), -- 0245: a debt of an import that was undone was never owed, as in the receivables ledger
    co AS MATERIALIZED (SELECT c.receivable_id AS id, sum(c.amount) AS s FROM public.receivable_collections c JOIN bt b ON b.id = c.branch_id
            WHERE c.tenant_id = t AND c.received_at < b.till GROUP BY 1),
    wo AS MATERIALIZED (SELECT w.receivable_id AS id, sum(w.amount) AS s FROM public.write_offs w JOIN bt b ON b.id = w.branch_id
            WHERE w.tenant_id = t AND w.created_at < b.till GROUP BY 1),
    pd AS MATERIALIZED (SELECT pa.invoice_line_id AS id, sum(pa.amount) AS s FROM public.payment_allocations pa JOIN bt b ON b.id = pa.branch_id
            WHERE pa.tenant_id = t AND pa.invoice_line_id IS NOT NULL AND NOT pa.is_simulated AND pa.created_at < b.till GROUP BY 1),
    dp AS MATERIALIZED (SELECT d.applied_line_id AS id, sum(d.amount) AS s FROM public.booking_deposits d JOIN bt b ON b.id = d.branch_id
            WHERE d.tenant_id = t AND d.applied_line_id IS NOT NULL AND d.state = 'applied' AND d.decided_at < b.till GROUP BY 1),
    rc AS MATERIALIZED (SELECT rl.invoice_line_id AS id, sum(rl.amount) AS s FROM public.receivable_lines rl JOIN rv ON rv.id = rl.receivable_id WHERE rl.tenant_id = t GROUP BY 1),
    x AS (
      SELECT rv.branch_id, least(rv.billed, (rv.created_at AT TIME ZONE rv.tz)::date) AS day, 'receivable'::text AS sk, rv.id AS sid,
             rv.amount - coalesce(co.s, 0) - coalesce(wo.s, 0) AS owed
        FROM rv LEFT JOIN co ON co.id = rv.id LEFT JOIN wo ON wo.id = rv.id
      UNION ALL
      SELECT l.branch_id, (i.issued_at AT TIME ZONE lb.tz)::date, CASE WHEN l.cancelled_amount > coalesce(tk.s, 0) AND lc.cancelled_at IS NULL THEN 'undated' ELSE 'invoice_line' END, l.id,
             l.line_total - coalesce(tk.till, 0) - CASE WHEN lc.cancelled_at < lb.till THEN l.cancelled_amount - coalesce(tk.s, 0) ELSE 0 END - coalesce(pd.s, 0) - coalesce(dp.s, 0) - coalesce(rc.s, 0)
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
        JOIN bt vb ON vb.id = v.branch_id AND v.closed_at < vb.till
        JOIN bt lb ON lb.id = l.branch_id
        LEFT JOIN lc ON lc.line_id = l.id LEFT JOIN tk ON tk.id = l.id LEFT JOIN pd ON pd.id = l.id LEFT JOIN dp ON dp.id = l.id LEFT JOIN rc ON rc.id = l.id
       WHERE l.tenant_id = t
         AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = l.tenant_id AND pk.invoice_line_id = l.id))
    SELECT x.branch_id, x.day, CASE WHEN x.sk = 'undated' THEN 'undated' WHEN p_to - x.day <= 30 THEN '0-30' WHEN p_to - x.day <= 60 THEN '31-60' WHEN p_to - x.day <= 90 THEN '61-90' ELSE '>90' END,
           x.owed, true, x.sk, x.sid, NULL, NULL, NULL::jsonb
      FROM x WHERE x.owed > 0 OR x.sk = 'undated';
  END IF;

  -- K5 Kewajiban prabayar at p_to: paid-not-delivered + package liability + patient balance + booking DP, from the T-104 sub-ledger
  -- movements up to p_to (branch view = where the liability arose); expiry slice: the package liability of packages whose validity ends
  -- within 30 days after p_to; `incomplete` rows count movements inside a pre-cutover residue (the roll-forward's completeness rule).
  IF p_kpi = 'k5' THEN
    -- 0187: only these four ledgers are computed; without p_detail one row per (branch, ledger, package), dated p_to, is kept
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH m AS MATERIALIZED (
      SELECT x.* FROM public.subledger_movements(t, ARRAY['paid_not_delivered','package_liability','patient_balance','booking_dp']) x WHERE x.day <= p_to)
    SELECT m.branch_id, m.day, m.ledger, m.amount, true, m.source_kind, m.source_id, m.object_kind, m.object_id::text, NULL::jsonb FROM m WHERE p_detail
    UNION ALL
    SELECT m.branch_id, p_to, m.ledger, sum(m.amount)::bigint, true, NULL, NULL, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END::text, NULL
      FROM m WHERE NOT p_detail GROUP BY m.branch_id, m.ledger, m.object_kind, CASE WHEN m.ledger = 'package_liability' THEN m.object_id END
    UNION ALL
    SELECT m.branch_id, m.day, 'incomplete', 1, false, m.source_kind, m.source_id, NULL, NULL, NULL FROM m WHERE m.incomplete;
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT f.branch_id, f.day, 'packages_expiring_30', f.amount, false, f.source_kind, f.source_id, f.grp1, f.grp2
      FROM pg_temp.dash_f f JOIN public.packages pk ON pk.tenant_id = t AND pk.id = f.grp2::uuid CROSS JOIN LATERAL (SELECT public.package_end_at(pk, p_to) AS ends OFFSET 0) y
     WHERE f.dim = 'package_liability' AND f.grp1 = 'package' AND y.ends > p_to AND y.ends <= p_to + 30
       -- 0658: package_end_at is asked only where its answer can fall in those 30 days: a package never extended ends on the local day of validity_end (or not at all),
       -- and these bounds hold every time zone, as v_lo and v_hi do; one that was extended is always asked
       AND (pk.validity_end >= v_lo AND pk.validity_end < (p_to + 32)::timestamp AT TIME ZONE 'UTC'
            OR pk.id IN (SELECT x.package_id FROM public.package_extensions x WHERE x.tenant_id = t));
  END IF;

  -- K6 Paket kedaluwarsa ke saldo: paid-unused value moved to balance at expiry, by close local date, selling branch
  IF p_kpi = 'k6' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT pk.sold_branch_id, public.tax_local_date(t, pk.closed_at, pk.sold_branch_id), 'expired_to_balance', pk.paid_unused_moved, true, 'package', pk.id, NULL, NULL
      FROM public.packages pk WHERE pk.tenant_id = t AND pk.state = 'expired' AND pk.paid_unused_moved > 0 AND pk.closed_at >= v_lo AND pk.closed_at < v_hi;
  END IF;

  -- K7 Kontribusi = K2 − material cost − product cost (moving-average movement values) − performer commission (entitlements and their
  -- adjustments), executing branch. Flags (counts, not money): `estimasi` = a bulk-estimated consumption line (0079), `uncosted` = a
  -- movement valued without a known cost (A-13: "biaya belum lengkap"), never shown as zero cost.
  IF p_kpi = 'k7' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), CASE m.kind WHEN 'consume' THEN 'material_cost' ELSE 'product_cost' END,
           v.value, true, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT m.branch_id, public.tax_local_date(t, m.created_at, m.branch_id), 'uncosted', 1, false, 'stock_movement', m.id, NULL, NULL
      FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
     WHERE m.tenant_id = t AND m.created_at >= v_lo AND m.created_at < v_hi AND v.uncosted_qty <> 0
       AND (m.kind = 'consume' AND m.source_kind = 'material_consumption' OR m.kind = 'dispense' AND m.source_kind = 'dispensing')
    UNION ALL
    SELECT c.branch_id, public.tax_local_date(t, c.consumed_at, c.branch_id), 'estimasi', 1, false, 'material_consumption_line', x.id, NULL, NULL
      FROM public.material_consumption_lines x JOIN public.material_consumptions c ON c.tenant_id = x.tenant_id AND c.id = x.consumption_id
     WHERE x.tenant_id = t AND x.estimated AND c.consumed_at >= v_lo AND c.consumed_at < v_hi
    UNION ALL
    SELECT e.branch_id, public.tax_local_date(t, e.accrued_at, e.branch_id), 'performer_commission', -e.amount, true, 'commission_entitlement', e.id, NULL, NULL
      FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE e.tenant_id = t AND e.accrued_at >= v_lo AND e.accrued_at < v_hi AND c.contribution_type IN ('performer','assistant')
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, x.adjusted_at, x.branch_id), 'performer_commission', -x.amount, true, 'commission_adjustment', x.id, NULL, NULL
      FROM public.commission_adjustments x JOIN public.commission_entitlements e ON e.tenant_id = x.tenant_id AND e.id = x.entitlement_id
      JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
     WHERE x.tenant_id = t AND x.adjusted_at >= v_lo AND x.adjusted_at < v_hi AND c.contribution_type IN ('performer','assistant');
  END IF;

  -- K8 Konsultasi jadi pembelian: consultation visits (a consultation-fee decision exists) and those waived by a qualifying purchase on
  -- that visit (BILL-4); visit check-in local date, visit branch
  IF p_kpi = 'k8' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.consultation_fees f JOIN public.visits v ON v.tenant_id = f.tenant_id AND v.id = f.visit_id
      CROSS JOIN LATERAL (SELECT 'consultation' UNION ALL SELECT 'purchase' WHERE f.state = 'waived' AND f.waiver = 'purchase') d(dim)
     WHERE f.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi;
  END IF;

  -- K9 Rencana dipilih: plan items recommended (not removed) by recommendation local date, plan item branch; count and value (the branch
  -- price effective at the recommendation, else the version's normal price, × quantity); selected = on a confirmed selection within
  -- 30 / 60 / 90 days
  IF p_kpi = 'k9' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH r AS (
      SELECT p.id, p.branch_id, public.tax_local_date(t, p.created_at, p.branch_id) AS day,
             p.qty * coalesce((SELECT bp.price FROM public.branch_prices bp WHERE bp.tenant_id = p.tenant_id AND bp.branch_id = p.branch_id AND bp.item_id = cv.item_id
                                  AND bp.state = 'active' AND bp.effective_from <= p.created_at ORDER BY bp.effective_from DESC LIMIT 1), cv.normal_price) AS value,
             (SELECT min(public.tax_local_date(t, s.confirmed_at, p.branch_id)) FROM public.selection_items si
                JOIN public.selections s ON s.tenant_id = si.tenant_id AND s.id = si.selection_id AND s.confirmed_at IS NOT NULL
               WHERE si.tenant_id = p.tenant_id AND si.plan_item_id = p.id) AS sel_day
        FROM public.plan_items p JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
       WHERE p.tenant_id = t AND p.created_at >= v_lo AND p.created_at < v_hi AND p.removed_at IS NULL)
    SELECT r.branch_id, r.day, d.dim, d.amount, false, 'plan_item', r.id, NULL, NULL
      FROM r CROSS JOIN LATERAL (
        SELECT 'recommended_count', 1::bigint UNION ALL SELECT 'recommended_value', r.value
        UNION ALL SELECT 'selected_' || w || '_count', 1 FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w
        UNION ALL SELECT 'selected_' || w || '_value', r.value FROM unnest(ARRAY[30,60,90]) w WHERE r.sel_day IS NOT NULL AND r.sel_day - r.day <= w) d(dim, amount);
  END IF;

  -- K10 / K11: visits of the canonical patient (merges followed); the first visit in the tenant is "new". K11: new patients of the period
  -- with a completed (closed) later visit within the SET-22 second-visit window in force at the first visit (D-06), first-visit branch.
  IF p_kpi IN ('k10','k11') THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    -- 0187: only the patients with a visit in the window, with every visit of theirs (the merged records too): the first visit and the
    -- earliest completed later day decide
    WITH p AS (SELECT DISTINCT public.patient_canonical(t, x.patient_id) AS cp FROM (
                 SELECT DISTINCT y.patient_id FROM public.visits y JOIN public.branches b ON b.tenant_id = y.tenant_id AND b.id = y.branch_id
                  WHERE y.tenant_id = t AND y.cancel_reason IS NULL AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi AND (y.checked_in_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to) x),
         r AS (SELECT p.cp, p.cp AS pid FROM p WHERE public.patient_canonical(t, p.cp) = p.cp
               UNION ALL
               SELECT p.cp, m.merged_id FROM p JOIN public.patient_merges m ON m.tenant_id = t AND m.survivor_id = p.cp AND m.undone_at IS NULL),
         v AS (SELECT x.id, x.branch_id, x.checked_in_at, x.closed_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day, r.cp
                 FROM r JOIN public.visits x ON x.tenant_id = t AND x.patient_id = r.pid AND x.cancel_reason IS NULL JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id),
         o AS (SELECT v.*, row_number() OVER (PARTITION BY v.cp ORDER BY v.checked_in_at, v.id) AS n FROM v),
         s AS (SELECT o.cp, min(o.day) AS day FROM o WHERE o.n > 1 AND o.closed_at IS NOT NULL GROUP BY o.cp)
    SELECT o.branch_id, o.day, CASE WHEN o.n = 1 AND NOT EXISTS (SELECT 1 FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed WHERE r.cp = o.cp) THEN 'new' ELSE 'returning' END, 1, false, 'visit', o.id, NULL, NULL FROM o WHERE p_kpi = 'k10' AND o.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT o.branch_id, o.day, d.dim, 1, false, 'visit', o.id, NULL, NULL
      FROM o LEFT JOIN s ON s.cp = o.cp CROSS JOIN LATERAL (
        SELECT 'new' UNION ALL
        SELECT 'second_visit' WHERE s.day - o.day <= coalesce((public.setting_value_at('SET-22', NULL, o.checked_in_at) ->> 'kunjungan_kedua')::integer, 60)) d(dim)
     WHERE p_kpi = 'k11' AND o.n = 1 AND NOT EXISTS (SELECT 1 FROM r JOIN public.patients p ON p.tenant_id = t AND p.id = r.pid AND p.opening_batch_id IS NOT NULL AND NOT p.opening_reversed WHERE r.cp = o.cp) AND o.day BETWEEN p_from AND p_to;
  END IF;

  -- K12 Tidak datang / batal < 24 jam (Panel 2 decision 2 (b)): appointments by start local date, booking branch. Numerator = no_show + a
  -- cancel less than 24 hours before the start (fixed KPI window, not SET-10). Denominator = the appointments that stayed on the book: not
  -- rescheduled, not cancelled 24 hours or more before the start, not an expired hold (held).
  -- 0235 (rulebook 20, amends DEC-121): an appointment the clinic cancelled is in neither, at any time before the start; it is its own dim, clinic_cause
  -- (Kendala klinik) or doctor_decision (Keputusan dokter). A cancellation without a stored cause counts as before.
  IF p_kpi = 'k12' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT ap.branch_id, public.tax_local_date(t, ap.starts_at, ap.branch_id), d.dim, 1, false, 'appointment', ap.id, NULL, NULL
      FROM public.appointments ap CROSS JOIN LATERAL (
        SELECT 'booked' WHERE ap.cancel_cause IS NULL UNION ALL
        SELECT 'no_show' WHERE ap.state = 'no_show' UNION ALL
        SELECT 'late_cancel' WHERE ap.state = 'cancelled' AND ap.cancel_cause IS NULL
            AND NOT EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.decision_code = 'visited_not_served') UNION ALL
        SELECT CASE ap.cancel_cause WHEN 'doctor' THEN 'doctor_decision' ELSE 'clinic_cause' END WHERE ap.cancel_cause IS NOT NULL) d(dim)
     WHERE ap.tenant_id = t AND ap.starts_at >= v_lo AND ap.starts_at < v_hi AND ap.state NOT IN ('rescheduled','held')
       AND NOT (ap.state = 'cancelled' AND ap.cancel_cause IS NULL AND ap.state_changed_at <= ap.starts_at - interval '24 hours')
       -- 0667: made by the walk-in form and undone with its arrival (visit_arrival_cancel): the clinic let nobody down
       AND NOT (ap.state = 'cancelled' AND ap.channel = 'walk_in' AND coalesce(ap.state_reason, '') = 'Kedatangan dibatalkan'
                AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.patient_id = ap.patient_id AND v.cancelled_appointment_id = ap.id));
  END IF;

  -- K14 Respons lead (Panel 2 decision 3 (a)): leads created inside the branch's opening hours (branch_is_open: weekly hours minus
  -- closures), by creation local date, lead branch; minutes to first response. Median and both on-time shares in `extra`: within 15 minutes
  -- (Appendix A literal) and within SET-20 (tenant SLA at creation). A lead without a branch or a response yet is counted as unanswered.
  -- r3 (review 3ba1bf52 F7) / r4 (re-review 3dcdb005 #2): amount = elapsed MICROSECONDS internally (timestamptz precision, lossless), so
  -- the thresholds compare exactly (<= 900 s, <= SET-20 × 60 s) and the median is taken before rounding; the public unit of the K14 amounts
  -- (by_dim / by_branch / rows) stays SECONDS (fraction kept), converted once at serialization; minutes only for display.
  IF p_kpi = 'k14' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), CASE WHEN l.first_response_at IS NULL THEN 'unanswered' ELSE 'answered' END,
           CASE WHEN l.first_response_at IS NULL THEN NULL ELSE (extract(epoch FROM l.first_response_at - l.created_at) * 1000000)::bigint END, false, 'lead', l.id,
           coalesce((public.setting_value_at('SET-20', NULL, l.created_at))::text, '15'), NULL
      FROM public.leads l WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi AND l.branch_id IS NOT NULL AND public.branch_is_open(l.branch_id, l.created_at);
  END IF;

  -- K15 Utilisasi performer (Panel 2 decision 4 (b)): per performer and branch-local day, the union of booked intervals (appointments not
  -- cancelled, rescheduled, no-show or an expired hold) and executed intervals (finished counted executions), clipped to the day, ÷ rostered
  -- work minutes less breaks, leave dates excluded (target_scorecard's roster rule, 0103). Rows: dim `covered` / `rostered` minutes, grp1 =
  -- performer staff id. lazy: interval union in SQL per performer-day; a range_agg (PG14+) rewrite if it shows up in a measured read.
  -- r3 (review 3ba1bf52 F4/F6) / r4 (re-review 3dcdb005 #1): the roster is the branch's PERFORMERS only — a staff member for whom
  -- booking_eligible (0061: a role row without a named `assists` demotion, or a named performs / supervised row within the delegation
  -- floor) holds for at least one service version IN EFFECT on the shift's local date (from its activation, coalesce(decided_at,
  -- created_at), until the next active version's) of an item the branch offers (branch_services, the booking rule's offer; it keeps
  -- no history, so today's offer — lazy: a dated offer table if branch menus start changing mid-period). Idle eligible staff count; a
  -- staff member who only assists, a cashier or a manager is not performer capacity. Each row keeps its normalized minutes once;
  -- the contributing appointments / executions / shifts ride along as non-additive `refs` metadata.
  IF p_kpi = 'k15' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH perf AS (
      SELECT DISTINCT s.branch_id, s.staff_id, s.shift_date FROM public.staff_shifts s
        JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
       WHERE s.tenant_id = t AND s.shift_date BETWEEN p_from AND p_to
         AND EXISTS (SELECT 1 FROM public.branch_services bs
                       JOIN public.catalog_items i ON i.tenant_id = bs.tenant_id AND i.id = bs.item_id AND i.kind = 'service'
                       JOIN public.catalog_versions v ON v.tenant_id = bs.tenant_id AND v.item_id = bs.item_id AND v.state IN ('active','superseded')
                      WHERE bs.tenant_id = t AND bs.branch_id = s.branch_id
                        AND coalesce(v.decided_at, v.created_at) < ((s.shift_date + 1)::timestamp AT TIME ZONE b.timezone)
                        AND NOT EXISTS (SELECT 1 FROM public.catalog_versions nx
                                         WHERE nx.tenant_id = v.tenant_id AND nx.item_id = v.item_id AND nx.version > v.version AND nx.state IN ('active','superseded')
                                           AND coalesce(nx.decided_at, nx.created_at) <= (s.shift_date::timestamp AT TIME ZONE b.timezone))
                        AND public.booking_eligible(t, s.branch_id, v.id, v.category, s.staff_id))),
    iv AS (
      SELECT ap.branch_id, ap.performer_staff_id AS staff, ap.starts_at AS s, ap.ends_at AS e, 'appointment'::text AS sk, ap.id AS sid
        FROM public.appointments ap WHERE ap.tenant_id = t AND ap.starts_at < v_hi AND ap.ends_at >= v_lo AND ap.state IN ('booked','confirmed','arrived')
      UNION ALL
      SELECT e.branch_id, e.performer_staff_id, e.started_at, e.finished_at, 'treatment_execution', e.id
        FROM public.treatment_executions e WHERE e.tenant_id = t AND e.state = 'finished' AND e.counted AND e.finished_at > e.started_at
         AND e.started_at < v_hi AND e.finished_at >= v_lo),
    dd AS (
      SELECT iv.branch_id, iv.staff, iv.sk, iv.sid, d::date AS day,
             greatest(iv.s, (d::date)::timestamp AT TIME ZONE b.timezone) AS s,
             least(iv.e, ((d::date) + 1)::timestamp AT TIME ZONE b.timezone) AS e
        FROM iv JOIN public.branches b ON b.tenant_id = t AND b.id = iv.branch_id
        CROSS JOIN LATERAL generate_series((iv.s AT TIME ZONE b.timezone)::date, ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date, interval '1 day') d
       WHERE (iv.s AT TIME ZONE b.timezone)::date <= p_to AND ((iv.e - interval '1 microsecond') AT TIME ZONE b.timezone)::date >= p_from),
    ord AS (SELECT dd.*, max(dd.e) OVER (PARTITION BY dd.branch_id, dd.staff, dd.day ORDER BY dd.s, dd.e ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS prev_e FROM dd),
    grp AS (SELECT ord.*, sum(CASE WHEN ord.prev_e IS NULL OR ord.s > ord.prev_e THEN 1 ELSE 0 END)
                            OVER (PARTITION BY ord.branch_id, ord.staff, ord.day ORDER BY ord.s, ord.e ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS g FROM ord),
    merged AS (SELECT grp.branch_id, grp.staff, grp.day, min(grp.s) AS s, max(grp.e) AS e FROM grp GROUP BY grp.branch_id, grp.staff, grp.day, grp.g)
    SELECT m.branch_id, m.day, 'covered', (sum(extract(epoch FROM m.e - m.s)) / 60)::bigint, false, 'performer_day', NULL::uuid, m.staff::text, NULL::text,
           (SELECT jsonb_agg(DISTINCT jsonb_build_object('source_kind', d.sk, 'source_id', d.sid)) FROM dd d
             WHERE d.branch_id = m.branch_id AND d.staff = m.staff AND d.day = m.day)
      FROM merged m GROUP BY m.branch_id, m.day, m.staff
    UNION ALL
    SELECT s.branch_id, s.shift_date, 'rostered',
           sum(CASE WHEN s.kind = 'work' THEN 1 ELSE -1 END
               * (extract(epoch FROM public.roster_instant(s.shift_date, s.ends, b.timezone) - public.roster_instant(s.shift_date, s.starts, b.timezone)))::bigint / 60)::bigint,
           false, 'performer_day', NULL::uuid, s.staff_id::text, NULL::text,
           jsonb_agg(jsonb_build_object('source_kind', 'staff_shift', 'source_id', s.id) ORDER BY s.starts, s.id)
      FROM public.staff_shifts s JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = s.branch_id
      JOIN perf ON perf.branch_id = s.branch_id AND perf.staff_id = s.staff_id AND perf.shift_date = s.shift_date
     WHERE s.tenant_id = t
       AND NOT EXISTS (SELECT 1 FROM public.staff_leave lv WHERE lv.tenant_id = s.tenant_id AND lv.staff_id = s.staff_id AND lv.cancelled_at IS NULL
                         AND s.shift_date BETWEEN lv.from_date AND lv.to_date)
     GROUP BY s.branch_id, s.shift_date, s.staff_id;
  END IF;

  -- K13 Konversi lead: leads by creation local date, lead branch; stages reached (booked, arrived, paid = converted); group 1 = source,
  -- group 2 = assignee staff id
  IF p_kpi = 'k13' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT l.branch_id, public.tax_local_date(t, l.created_at, l.branch_id), d.dim, 1, false, 'lead', l.id, l.source, l.assignee_staff_id::text
      FROM public.leads l CROSS JOIN LATERAL (
        SELECT 'lead' UNION ALL SELECT 'booked' WHERE l.booked_at IS NOT NULL UNION ALL SELECT 'arrived' WHERE l.arrived_at IS NOT NULL
        UNION ALL SELECT 'paid' WHERE l.converted_at IS NOT NULL) d(dim)
     WHERE l.tenant_id = t AND l.created_at >= v_lo AND l.created_at < v_hi;
  END IF;

  -- K16 Lampiran produk: visits with a finished counted treatment, and those with a product line on an issued invoice of the visit
  IF p_kpi = 'k16' THEN
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    SELECT v.branch_id, public.tax_local_date(t, v.checked_in_at, v.branch_id), d.dim, 1, false, 'visit', v.id, NULL, NULL
      FROM public.visits v CROSS JOIN LATERAL (
        SELECT 'treatment_visit' UNION ALL
        SELECT 'with_product' WHERE EXISTS (
          SELECT 1 FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.catalog_items ci ON ci.tenant_id = l.tenant_id AND ci.id = l.item_id
           WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'issued' AND ci.kind = 'product')) d(dim)
     WHERE v.tenant_id = t AND v.checked_in_at >= v_lo AND v.checked_in_at < v_hi
       AND EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id
                                         AND e.state = 'finished' AND e.counted);
  END IF;

  -- K17 Komisi terutang (Panel 2 decision 5 (a); r3 review 3ba1bf52 F3, Sol 2026-11-20): owed at p_to from DATED movements, the
  -- commission_payable roll-forward (0121): entitlements (accrued_at) + adjustments (adjusted_at) + the net actually paid, signed negative,
  -- dated payout_batches.paid_at (payout_batch_lines.net_payable — carry-forward and staff receivables already inside the batch line, never
  -- subtracted again). dims accrued / adjusted / paid_net are money and sum to the owed total. The batches' CURRENT workflow state is not
  -- history (a rejection deletes a batch's items, 0102), so it is reported apart in extra.current_workflow (gross rupiah as of now,
  -- informational, never part of owed). grp1 = staff id, grp2 = contribution type (paid_net: '-', a batch line has none).
  IF p_kpi = 'k17' THEN
    -- 0187: refs carries the state of the row's batch now (extra.current_workflow). Without p_detail one row per (branch, part, staff, type,
    -- batch state) is kept, dated p_to for the period and the day before p_from for everything earlier.
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2, refs)
    WITH x AS (
      SELECT e.branch_id, (e.accrued_at AT TIME ZONE b.timezone)::date AS day, 'accrued' AS dim, e.amount, 'commission_entitlement' AS sk, e.id AS sid,
             e.staff_id, c.contribution_type AS ct, pb.state
        FROM public.commission_entitlements e JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = e.tenant_id AND bi.entitlement_id = e.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE e.tenant_id = t AND e.amount <> 0 AND e.accrued_at < v_hi
      UNION ALL
      SELECT ad.branch_id, (ad.adjusted_at AT TIME ZONE b.timezone)::date, CASE WHEN ad.after_payout AND p_to >= public.kpi_definition_since('k17') THEN 'taken_back' ELSE 'adjusted' END, ad.amount, 'commission_adjustment', ad.id, ad.staff_id, c.contribution_type, pb.state
        FROM public.commission_adjustments ad JOIN public.commission_entitlements e ON e.tenant_id = ad.tenant_id AND e.id = ad.entitlement_id
        JOIN public.commission_contributions c ON c.tenant_id = e.tenant_id AND c.id = e.contribution_id
        JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
        LEFT JOIN public.payout_batch_items bi ON bi.tenant_id = ad.tenant_id AND bi.adjustment_id = ad.id
        LEFT JOIN public.payout_batches pb ON pb.tenant_id = bi.tenant_id AND pb.id = bi.batch_id
       WHERE ad.tenant_id = t AND ad.amount <> 0 AND ad.adjusted_at < v_hi
      UNION ALL
      SELECT NULL::uuid, public.tax_local_date(t, pb.paid_at, NULL), 'paid_net', -l.net_payable, 'payout_batch', pb.id, l.staff_id, NULL, NULL
        FROM public.payout_batches pb JOIN public.payout_batch_lines l ON l.tenant_id = pb.tenant_id AND l.batch_id = pb.id
       WHERE pb.tenant_id = t AND pb.state = 'paid' AND l.net_payable > 0 AND (p_to >= public.kpi_definition_since('k17')) IS NOT TRUE
      UNION ALL -- P11 (rulebook 105): what the paid batches cleared of commission owed, what turned into a debt, and the staff debts
      SELECT m.branch_id, m.day, CASE WHEN m.ledger = 'staff_receivable' THEN 'staff_debt' WHEN m.term = 'moved' THEN 'moved' ELSE 'paid_net' END, m.amount, m.source_kind, m.source_id, m.object_id, NULL, NULL
        FROM public.subledger_movements(t, ARRAY['commission_payable','staff_receivable']) m
       WHERE p_to >= public.kpi_definition_since('k17') AND (m.ledger = 'staff_receivable' OR m.term IN ('paid','moved')))
    SELECT x.branch_id, x.day, x.dim, x.amount, true, x.sk, x.sid, x.staff_id::text, x.ct, to_jsonb(x.state) FROM x WHERE p_detail AND x.day <= p_to
    UNION ALL
    SELECT x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, sum(x.amount)::bigint, true, NULL, NULL, x.staff_id::text, x.ct, to_jsonb(x.state)
      FROM x WHERE NOT p_detail AND x.day <= p_to GROUP BY x.branch_id, CASE WHEN x.day >= p_from THEN p_to ELSE p_from - 1 END, x.dim, x.staff_id, x.ct, x.state;
  END IF;

  -- K18 Risiko stok: now (dated p_to) — items whose fit quantity is below the branch minimum; fit batches expiring within the branch's
  -- SET-27 warning days; and, in the period, count lines with a variance on applied counts (by close local date)
  IF p_kpi = 'k18' THEN
    -- 0657: the day and the warning days once per branch, the batches read once. stock_unfit_reason decides only where it can say more than state and expiry: another state, or an item that ever had
    -- a pack without a number, or that the clinic makes itself. A new reason there needs its items in `ask` (tests/reporting/owner-speed.test.ts compares with the rule itself).
    INSERT INTO pg_temp.dash_f (branch_id, day, dim, amount, money, source_kind, source_id, grp1, grp2)
    WITH d AS MATERIALIZED (
      SELECT br.id AS branch_id, public.stock_local_date(t, br.id, v_now) AS today, public.stock_expiry_days(t, br.id, v_now) AS days FROM public.branches br WHERE br.tenant_id = t),
    ask AS MATERIALIZED (
      SELECT x.item_id FROM public.stock_item_profiles x WHERE x.tenant_id = t AND x.no_pack_number UNION SELECT m.item_id FROM public.stock_makings m WHERE m.tenant_id = t),
    vial AS MATERIALIZED ( -- what stock_fit_qty takes off a fit batch
      SELECT v.batch_id, sum(v.remaining) AS lapsed FROM public.opened_vials v WHERE v.tenant_id = t AND v.state = 'open' AND public.stock_vial_unfit(v, v_now) IS NOT NULL GROUP BY v.batch_id),
    fit AS MATERIALIZED (
      SELECT b.id, b.branch_id, b.item_id, b.expiry, b.quantity, d.today + d.days AS until
        FROM public.stock_batches b JOIN d ON d.branch_id = b.branch_id
       WHERE b.tenant_id = t AND CASE WHEN b.state IN ('recalled','quarantined','temperature_excursion') OR b.expiry <= d.today THEN false
                                      WHEN b.state <> 'active' OR b.item_id IN (SELECT k.item_id FROM ask k) THEN public.stock_unfit_reason(b, v_now) IS NULL
                                      ELSE true END)
    SELECT l.branch_id, p_to, 'below_min', 1, false, 'stock_item', l.item_id, NULL, NULL
      FROM public.stock_levels l
      LEFT JOIN (SELECT f.branch_id, f.item_id, sum(f.quantity - coalesce(v.lapsed, 0)) AS qty FROM fit f LEFT JOIN vial v ON v.batch_id = f.id GROUP BY f.branch_id, f.item_id) h
             ON h.branch_id = l.branch_id AND h.item_id = l.item_id
     WHERE l.tenant_id = t AND l.min_qty IS NOT NULL AND coalesce(h.qty, 0) < l.min_qty
    UNION ALL
    SELECT f.branch_id, p_to, 'expiring', 1, false, 'stock_batch', f.id, NULL, NULL
      FROM fit f WHERE f.quantity > 0 AND f.expiry <= f.until
    UNION ALL
    SELECT x.branch_id, public.tax_local_date(t, c.closed_at, c.branch_id), 'variance', 1, false, 'stock_count_line', x.id, NULL, CASE WHEN x.counted_qty < x.system_qty THEN 'short' ELSE 'surplus' END
      FROM public.stock_count_lines x JOIN public.stock_counts c ON c.tenant_id = x.tenant_id AND c.id = x.count_id
     WHERE x.tenant_id = t AND c.state = 'applied' AND c.closed_at >= v_lo AND c.closed_at < v_hi AND x.counted_qty IS NOT NULL AND x.counted_qty <> x.system_qty;
  END IF;

  -- the period (K4, K5 and K17 rows are a stock at p_to; K18's current rows are dated p_to) and the branch view
  IF p_kpi = 'k17' THEN  -- earned in the period: gross + adjustments with their date inside it (target_scorecard's commission_net)
    v_extra := jsonb_build_object('earned_net', (SELECT coalesce(sum(f.amount), 0)::bigint FROM pg_temp.dash_f f WHERE f.day BETWEEN p_from AND p_to
                                                   AND f.dim IN ('accrued','adjusted','taken_back') AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)),
      -- informational: gross rupiah of the entitlements / adjustments up to p_to by their batch's state NOW (not history; not owed)
      'current_workflow', (SELECT jsonb_build_object('as_of', v_now,
          'accrued', coalesce(sum(f.amount) FILTER (WHERE f.refs IS NULL OR f.refs #>> '{}' = 'draft'), 0)::bigint,
          'pending_approval', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'pending_approval'), 0)::bigint,
          'approved', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'approved'), 0)::bigint,
          'paid', coalesce(sum(f.amount) FILTER (WHERE f.refs #>> '{}' = 'paid'), 0)::bigint)
        FROM pg_temp.dash_f f
       WHERE f.dim IN ('accrued','adjusted','taken_back') AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)));
    IF p_to >= public.kpi_definition_since('k17') THEN
      v_extra := v_extra || (SELECT jsonb_build_object('since', public.kpi_definition_since('k17'), 'staff_debt', coalesce(sum(x.s), 0)::bigint,
          'staff_debt_by_staff', coalesce(jsonb_object_agg(x.g, x.s) FILTER (WHERE x.s <> 0), '{}'::jsonb))
        FROM (SELECT f.grp1 g, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.dim = 'staff_debt' AND f.day <= p_to AND (a.branch_id IS NULL OR f.branch_id = a.branch_id) GROUP BY f.grp1) x);
      DELETE FROM pg_temp.dash_f f WHERE f.dim IN ('staff_debt','taken_back'); -- never part of commission owed
      UPDATE pg_temp.dash_f SET dim = 'adjusted' WHERE dim = 'moved';
    END IF;
  END IF;
  DELETE FROM pg_temp.dash_f f WHERE NOT (f.day BETWEEN p_from AND p_to OR p_kpi IN ('k4','k5','k17') AND f.day <= p_to)
                                  OR a.branch_id IS NOT NULL AND f.branch_id IS DISTINCT FROM a.branch_id;
  IF p_kpi = 'k14' THEN
    v_extra := (SELECT jsonb_build_object('leads', count(*), 'answered', count(f.amount),
                  'median_minutes', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY f.amount) FILTER (WHERE f.amount IS NOT NULL) / 60000000.0)::numeric, 1),
                  'within_15m', count(*) FILTER (WHERE f.amount <= 900000000), 'within_sla', count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000),
                  'sla_minutes', (public.setting_value_at('SET-20', NULL, v_now))::integer)
                  FROM pg_temp.dash_f f)
              -- r4 (#3): within_sla is per lead against the SET-20 in effect at its entry; sla_mix says which thresholds the count mixes
              -- (sla_minutes is today's setting only, never the label of the historical count)
              || jsonb_build_object('sla_mix', coalesce((SELECT jsonb_agg(jsonb_build_object('minutes', x.m, 'leads', x.n, 'within', x.w) ORDER BY x.m) FROM (
                   SELECT f.grp1::integer m, count(*) n, count(*) FILTER (WHERE f.amount <= f.grp1::bigint * 60000000) w FROM pg_temp.dash_f f GROUP BY 1) x), '[]'::jsonb));
  ELSIF p_kpi = 'k15' THEN
    v_extra := (SELECT jsonb_build_object('covered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'covered'), 0)::bigint,
                  'rostered_minutes', coalesce(sum(f.amount) FILTER (WHERE f.dim = 'rostered'), 0)::bigint) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k4' THEN
    v_extra := jsonb_build_object('undated_cancellations', (SELECT count(*) FROM pg_temp.dash_f f WHERE f.dim = 'undated'),
                                  'complete', NOT EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated'))
               || CASE WHEN p_to >= public.kpi_definition_since('k4') THEN jsonb_build_object('since', public.kpi_definition_since('k4')) ELSE '{}'::jsonb END;
    IF EXISTS (SELECT 1 FROM pg_temp.dash_f f WHERE f.dim = 'undated') THEN TRUNCATE pg_temp.dash_f; END IF;  -- never a partial total or aging
  ELSIF p_kpi = 'k12' THEN
    v_extra := (SELECT jsonb_build_object('booked', count(*) FILTER (WHERE f.dim = 'booked'), 'failed', count(*) FILTER (WHERE f.dim IN ('no_show','late_cancel')),
                  'clinic_cause', count(*) FILTER (WHERE f.dim = 'clinic_cause'), 'doctor_decision', count(*) FILTER (WHERE f.dim = 'doctor_decision'),
                  'since', public.kpi_definition_since('k12')) FROM pg_temp.dash_f f);
  ELSIF p_kpi = 'k18' THEN  -- 0235 (LEDGER-11): shortages and surpluses apart, per branch too
    v_extra := (SELECT jsonb_build_object('short', count(*) FILTER (WHERE f.grp2 = 'short'), 'surplus', count(*) FILTER (WHERE f.grp2 = 'surplus'),
                  'by_branch', coalesce((SELECT jsonb_object_agg(y.branch_id, jsonb_build_object('short', y.s, 'surplus', y.p)) FROM (
                     SELECT g.branch_id, count(*) FILTER (WHERE g.grp2 = 'short') s, count(*) FILTER (WHERE g.grp2 = 'surplus') p FROM pg_temp.dash_f g WHERE g.dim = 'variance' GROUP BY g.branch_id) y), '{}'::jsonb))
                  FROM pg_temp.dash_f f WHERE f.dim = 'variance');
    IF a.role IN ('owner','finance','purchasing','manager','admin_pusat','auditor') THEN  -- at average cost, for the roles that read stock value; uncosted: movements without a known cost
      v_extra := v_extra || (SELECT jsonb_build_object('short_value', coalesce(-sum(v.value) FILTER (WHERE m.quantity < 0), 0)::bigint, 'surplus_value', coalesce(sum(v.value) FILTER (WHERE m.quantity > 0), 0)::bigint,
                    'uncosted', count(*) FILTER (WHERE v.uncosted_qty <> 0))
                    FROM public.stock_movements m JOIN public.stock_movement_values v ON v.tenant_id = m.tenant_id AND v.movement_id = m.id
                   WHERE m.tenant_id = t AND m.kind = 'adjust' AND m.source_kind = 'stock_count' AND m.created_at >= v_lo AND m.created_at < v_hi AND (a.branch_id IS NULL OR m.branch_id = a.branch_id)
                     AND public.tax_local_date(t, m.created_at, m.branch_id) BETWEEN p_from AND p_to);
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'kpi', p_kpi, 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', v_now, 'extra', v_extra,
    'total', (SELECT sum(f.amount) FILTER (WHERE f.money) FROM pg_temp.dash_f f),
    'by_dim', coalesce((SELECT jsonb_object_agg(x.dim, x.s) FROM (SELECT f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.dim) x), '{}'::jsonb),
    'by_branch', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT coalesce(x.branch_id::text, '-') k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.branch_id, f.dim, CASE WHEN p_kpi = 'k14' THEN trim_scale(sum(f.amount) / 1000000.0) ELSE sum(f.amount) END s FROM pg_temp.dash_f f GROUP BY f.branch_id, f.dim) x GROUP BY x.branch_id) y), '{}'::jsonb),
    'by_grp1', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp1 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT f.grp1, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE f.grp1 IS NOT NULL AND p_kpi IN ('k13','k15','k17') GROUP BY f.grp1, f.dim) x GROUP BY x.grp1) y), '{}'::jsonb),
    'by_grp2', coalesce((SELECT jsonb_object_agg(y.k, y.d) FROM (
        SELECT x.grp2 k, jsonb_object_agg(x.dim, x.s) d
          FROM (SELECT coalesce(f.grp2, '-') grp2, f.dim, sum(f.amount)::bigint s FROM pg_temp.dash_f f WHERE p_kpi IN ('k13','k17') GROUP BY 1, f.dim) x GROUP BY x.grp2) y), '{}'::jsonb),
    'rows', CASE WHEN p_detail THEN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', f.branch_id, 'day', f.day, 'dim', f.dim, 'amount', CASE WHEN p_kpi = 'k14' THEN trim_scale(f.amount / 1000000.0) ELSE f.amount END,
                                                                                  'source_kind', f.source_kind, 'source_id', f.source_id)
                                                          || CASE WHEN p_kpi = 'k15' THEN jsonb_build_object('grp1', f.grp1, 'refs', coalesce(f.refs, '[]'::jsonb)) ELSE '{}'::jsonb END
                                                        ORDER BY f.day, f.dim, f.grp1, f.source_id, f.source_kind, f.branch_id, f.amount, f.grp2) FROM pg_temp.dash_f f), '[]'::jsonb) END);
END
$function$;--> statement-breakpoint

-- followup_scan_tenant (on drizzle/0625_appointment_ahead.sql:8)
CREATE OR REPLACE FUNCTION public.followup_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $function$
DECLARE
  t record;
  c record;
  v_now timestamptz := clock_timestamp();
  r record;
  v_today date;
  v_exp date;
  v_d integer;
  v_k integer;
  v_step text;
  v_paid bigint;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'followup_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    -- control_due (Scenario PR-30): a scheduled free control whose source line is issued and not refunded, from control_date − 2 to valid_until
    FOR c IN SELECT cc.id, cc.branch_id, cc.patient_id, cc.control_date, cc.valid_until, il.invoice_id, il.plan_item_id
               FROM public.consultation_controls cc
               JOIN public.invoice_lines il ON il.tenant_id = cc.tenant_id AND il.id = cc.invoice_line_id
               JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
              WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled'
                AND NOT public.consultation_line_refunded(cc.tenant_id, cc.invoice_line_id, NULL, 0) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.control_date - 2 OR v_today > c.valid_until;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'control_due', 'consultation_control', c.id, 'due', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id,
          (SELECT pi.plan_id FROM public.plan_items pi WHERE pi.tenant_id = t.tenant_id AND pi.id = c.plan_item_id), c.branch_id, v_now),
        c.control_date - 2, v_now);
    END LOOP;
    -- package_stage (DEC-105, 0376): an active, unexpired package with an available session, none reserved and no appointment of the patient to come.
    -- Due on package_due_on: the clinic's confirmed interval of the next service after the last session (30 days without one), or 14 days after the
    -- sale when no session was used ('not_started'; our own provisional value). An open step that no longer holds is closed by the scan (diganti);
    -- the step comes back with the next number when the appointment that closed it falls away.
    UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
     WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.state = 'open'
       AND NOT EXISTS (SELECT 1 FROM public.packages pk WHERE pk.tenant_id = f.tenant_id AND pk.id = f.source_id AND public.package_waits(pk, v_now)
                         AND (f.step = public.package_step(pk) OR left(f.step, length(public.package_step(pk)) + 1) = public.package_step(pk) || '_'));
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, public.package_due_on(pk) AS due_on, public.package_step(pk) AS step
               FROM public.packages pk WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_waits(pk, v_now) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      SELECT count(*) INTO v_k FROM public.followups f WHERE f.tenant_id = t.tenant_id AND f.rule_code = 'package_stage' AND f.source_id = c.id
         AND f.state = 'dismissed' AND f.outcome = 'diganti' AND (f.step = c.step OR left(f.step, length(c.step) + 1) = c.step || '_');
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_stage', 'package', c.id, c.step || CASE WHEN v_k > 0 THEN '_' || (v_k + 1) ELSE '' END, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- package_expiry (SET-23): the smallest threshold d already crossed while unused sessions remain; an earlier still-open expiry step of the
    -- package is closed by the scan (dismissed, diganti — no staff).
    FOR c IN SELECT pk.id, pk.sold_branch_id AS branch_id, pk.patient_id, pk.invoice_id, pk.validity_end
               FROM public.packages pk
              WHERE pk.tenant_id = t.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > v_now
                AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state IN ('available','reserved')) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_exp := public.followup_branch_today(t.tenant_id, c.branch_id, c.validity_end);
      SELECT min(d) INTO v_d FROM (SELECT (x #>> '{}')::integer AS d FROM jsonb_array_elements(public.followup_setting(t.tenant_id, 'SET-23', v_now)) x) th
       WHERE v_today >= v_exp - d;
      CONTINUE WHEN v_d IS NULL OR v_today > v_exp;
      -- a package that was extended gets a new set of steps for its new last day (d7, then d7_x1): a closed step is never made again
      v_step := 'd' || v_d || coalesce((SELECT '_x' || count(*) FROM public.package_extensions x WHERE x.tenant_id = t.tenant_id AND x.package_id = c.id AND x.kind <> 'restore' HAVING count(*) > 0), '');
      v_k := public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'package_expiry', 'package', c.id, v_step, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, c.invoice_id, NULL, c.branch_id, v_now), v_exp - v_d, v_now);
      v_n := v_n + v_k;
      UPDATE public.followups SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE tenant_id = t.tenant_id AND rule_code = 'package_expiry' AND source_id = c.id AND state = 'open' AND step <> v_step;
    END LOOP;
    -- instalment_locked: an active package schedule whose package still has an available session; each row past due and not covered by
    -- what was paid since the schedule was set (the T-083 coverage rule).
    FOR c IN SELECT s.id AS schedule_id, s.branch_id, s.patient_id, s.package_id, s.base_paid
               FROM public.instalment_schedules s JOIN public.packages pk ON pk.tenant_id = s.tenant_id AND pk.id = s.package_id AND pk.state = 'active'
              WHERE s.tenant_id = t.tenant_id AND s.state = 'active' AND s.package_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.package_sessions ps WHERE ps.tenant_id = pk.tenant_id AND ps.package_id = pk.id AND ps.state = 'available') LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      v_paid := public.instalment_target_paid(t.tenant_id, c.package_id, NULL) - c.base_paid;
      FOR r IN SELECT x.id, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
        CONTINUE WHEN r.due_on >= v_today OR v_paid >= r.cum;
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'instalment_locked', 'instalment_row', r.id, 'overdue', 'cs',
          NULL, r.due_on, v_now);
      END LOOP;
    END LOOP;
    -- receivable: an open receivable with a remaining amount; with an active schedule each uncovered row due by today, else one 'open' step.
    FOR c IN SELECT rc.id, rc.branch_id, rc.patient_id, rc.collected_amount, rc.created_at,
                    (SELECT s.id FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS schedule_id,
                    (SELECT s.base_paid FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS base_paid,
                    (SELECT s.version FROM public.instalment_schedules s WHERE s.tenant_id = rc.tenant_id AND s.receivable_id = rc.id AND s.state = 'active') AS version
               FROM public.receivables rc
              WHERE rc.tenant_id = t.tenant_id AND rc.state = 'open' AND rc.amount - rc.collected_amount - rc.written_off_amount > 0 LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      IF c.schedule_id IS NULL THEN
        v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id, 'open', 'cs', NULL,
          public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at), v_now);
      ELSE
        FOR r IN SELECT x.seq, x.due_on, sum(x.amount) OVER (ORDER BY x.seq) AS cum FROM public.instalment_rows x
                  WHERE x.tenant_id = t.tenant_id AND x.schedule_id = c.schedule_id ORDER BY x.seq LOOP
          CONTINUE WHEN r.due_on > v_today OR c.collected_amount - c.base_paid >= r.cum;
          v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'receivable', 'receivable', c.id,
            CASE WHEN c.version > 1 THEN 'v' || c.version || '_' ELSE '' END || 'row_' || r.seq, 'cs', NULL,
            r.due_on, v_now);
        END LOOP;
      END IF;
    END LOOP;
    -- plan_unselected (SET-22 kunjungan_kedua): an active plan with a non-removed item neither selected nor on an issued invoice line, the
    -- window after the plan's date passed.
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'kunjungan_kedua')::integer;
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, cp.created_at FROM public.care_plans cp
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active' AND NOT EXISTS (SELECT 1 FROM public.plan_choice_notes n WHERE n.tenant_id = cp.tenant_id AND n.plan_id = cp.id AND n.kind = 'think')
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                  AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id AND NOT public.selection_item_withdrawn(si.tenant_id, si.id)), 0) < pi.qty
                  AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                                   WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'unselected', 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now),
        public.followup_branch_today(t.tenant_id, c.branch_id, c.created_at) + v_k, v_now);
    END LOOP;
    -- a stage whose week has come: an earlier stage was given, something of this one is left, and the patient has no appointment ahead and is not here now
    FOR c IN SELECT cp.id, cp.branch_id, cp.patient_id, w.key AS stage, public.followup_branch_today(t.tenant_id, cp.branch_id, cp.created_at) + 7 * w.value::integer AS due_on
               FROM public.care_plans cp
               CROSS JOIN LATERAL (SELECT d.stage_weeks FROM public.plan_details d WHERE d.tenant_id = cp.tenant_id AND d.plan_id = cp.id ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) d
               CROSS JOIN LATERAL jsonb_each_text(d.stage_weeks) w
              WHERE cp.tenant_id = t.tenant_id AND cp.state = 'active'
                AND EXISTS (SELECT 1 FROM public.plan_items pi JOIN public.treatment_executions e ON e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted
                             WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage < w.key::integer)
                AND EXISTS (SELECT 1 FROM public.plan_items pi WHERE pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.stage = w.key::integer AND pi.removed_at IS NULL
                             AND NOT public.plan_item_silent(pi.tenant_id, pi.id)
                             AND (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = pi.tenant_id AND e.plan_item_id = pi.id AND e.counted) < pi.qty
                             AND NOT EXISTS (SELECT 1 FROM public.selection_items si JOIN public.dispensings ds ON ds.tenant_id = si.tenant_id AND ds.selection_item_id = si.id AND ds.state = 'handed'
                                              WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id))
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = cp.tenant_id AND v.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id))) AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = cp.tenant_id AND ap.patient_id = ANY (public.patient_cluster(cp.tenant_id, public.patient_canonical(cp.tenant_id, cp.patient_id)))
                                 AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today < c.due_on;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'plan_unselected', 'care_plan', c.id, 'stage_' || c.stage, 'bc',
        public.followup_guiding_bc(t.tenant_id, c.patient_id, NULL, c.id, c.branch_id, v_now), c.due_on, v_now);
    END LOOP;
    -- dormant (SET-22 tidak_datang): a canonical patient with a closed visit, no open visit and no live appointment in the cluster, the last
    -- visit older than the threshold; keyed to that last visit (a later visit and a new dormancy make a new step).
    v_k := (public.followup_setting(t.tenant_id, 'SET-22', v_now) ->> 'tidak_datang')::integer;
    FOR c IN SELECT pt.id AS patient_id, lv.id AS visit_id, lv.branch_id, lv.checked_in_at
               FROM public.patients pt
               CROSS JOIN LATERAL (SELECT v.id, v.branch_id, v.checked_in_at FROM public.visits v
                                    WHERE v.tenant_id = pt.tenant_id AND v.cancel_reason IS NULL AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) lv
              WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND v.closed_at IS NULL)
                AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (public.patient_cluster(pt.tenant_id, pt.id))
                                 AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)) LOOP
      v_today := coalesce(p_today, public.followup_branch_today(t.tenant_id, c.branch_id, v_now));
      CONTINUE WHEN v_today <= public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k;
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id,
        'visit_' || replace(c.visit_id::text, '-', ''), 'cs', NULL, public.followup_branch_today(t.tenant_id, c.branch_id, c.checked_in_at) + v_k + 1, v_now);
    END LOOP;
    -- 0514: the same for a patient who came with an import and has not been here yet, by the last visit of the old system. Every old patient would be due on the first
    -- night, so at most 20 new ones a branch and night, the last seen first; due that day.
    FOR c IN SELECT z.patient_id, z.branch_id, z.today FROM (
               SELECT y.*, row_number() OVER (PARTITION BY y.branch_id ORDER BY y.last_on DESC, y.patient_id) AS n FROM (
                 SELECT pt.id AS patient_id, pt.registered_branch_id AS branch_id, public.patient_old_last_visit(pt.tenant_id, k.ids) AS last_on,
                        coalesce(p_today, public.followup_branch_today(t.tenant_id, pt.registered_branch_id, v_now)) AS today
                   FROM public.patients pt CROSS JOIN LATERAL (SELECT public.patient_cluster(pt.tenant_id, pt.id) AS ids) k
                  WHERE pt.tenant_id = t.tenant_id AND pt.opening_batch_id IS NOT NULL AND NOT pt.opening_reversed AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                    AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = pt.tenant_id AND v.cancel_reason IS NULL AND v.patient_id = ANY (k.ids))
                    AND NOT EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = pt.tenant_id AND ap.patient_id = ANY (k.ids) AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap))
                    AND NOT EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = pt.tenant_id AND f.rule_code = 'dormant' AND f.source_id = pt.id AND f.step = 'old_system')) y
                WHERE y.last_on IS NOT NULL AND y.today > y.last_on + v_k) z WHERE z.n <= 20 LOOP
      v_n := v_n + public.followup_create(t.tenant_id, c.branch_id, c.patient_id, 'dormant', 'patient', c.patient_id, 'old_system', 'cs', NULL, c.today, v_now);
    END LOOP;
  END LOOP;
  RETURN v_n;
END
$function$;--> statement-breakpoint

-- automation_scan_tenant (on drizzle/0625_appointment_ahead.sql:192)
CREATE OR REPLACE FUNCTION public.automation_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  t record;
  c record;
  v_set jsonb;
  v_cap integer;
  v_k integer;
  v_tz text;
  v_today date;
  v_care uuid;
  v_remind uuid;
  v_promo uuid;
  v_birthday uuid;
  v_survey uuid;
  v_control uuid;
  v_plan uuid;
  v_review uuid;
  v_open boolean;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'automation_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  FOR t IN SELECT tr.id AS tenant_id FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended') ORDER BY tr.id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || t.tenant_id::text, 0));
    v_set := public.followup_setting(t.tenant_id, 'SET-19', v_now);
    v_cap := (v_set ->> 'batas_harian')::integer;
    v_care := public.automation_template(t.tenant_id, 'tindak_lanjut_perawatan', 'utility');
    v_remind := public.automation_template(t.tenant_id, 'pengingat_janji', 'utility');
    v_promo := public.automation_template(t.tenant_id, 'isi_ulang_produk', 'marketing');
    v_birthday := public.automation_template(t.tenant_id, 'sapaan_ulang_tahun', 'marketing');
    -- P27 (rule 188): care and promo each have their own template, so one text never serves both
    v_survey := public.automation_template(t.tenant_id, 'survei_kunjungan', 'utility');
    v_control := public.automation_template(t.tenant_id, 'kontrol_dokter', 'utility');
    v_plan := public.automation_template(t.tenant_id, 'rencana_perawatan', 'marketing');
    v_review := public.automation_template(t.tenant_id, 'ajakan_ulasan', 'marketing');
    -- while the legal gate is closed no promo scenario writes a row, so nothing is used up and nothing waits
    v_open := public.campaign_gate_open(t.tenant_id);

    -- pengingat: H-k before a booked / confirmed appointment (H-1 and same day are T-095's) → ('care_reminder', 'appointment')
    v_k := (v_set ->> 'pengingat')::integer;
    IF v_k IS NOT NULL THEN
      FOR c IN SELECT ap.id, ap.branch_id, ap.patient_id, ap.starts_at, b.timezone FROM public.appointments ap
                 JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
                WHERE ap.tenant_id = t.tenant_id AND ap.state IN ('booked','confirmed') AND ap.starts_at > v_now
                  AND (ap.starts_at AT TIME ZONE b.timezone)::date = (v_now AT TIME ZONE b.timezone)::date + v_k LOOP
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'pengingat', 'appointment', c.id, c.patient_id, v_k, v_today, v_cap,
                                        (c.starts_at AT TIME ZONE c.timezone)::date, c.timezone, 'care_reminder', 'appointment', c.id, v_remind, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- after the visit. Care ('care_reminder', 'followup'): aftercare (needs a counted execution), kepuasan (stops after a refusal), belum_jadwal
    -- (only a check-up the doctor asked for that has no appointment yet, on the cluster's latest visit). Promo ('promo', 'patient'): rencana (an
    -- unselected, unbilled, non-removed plan item from the visit's examinations) and ulasan (rule 189: the same link for everyone of 18 or older with
    -- promo consent, 3 days after the visit, once in 12 months, never by score; on only when the clinic has the approved template)
    FOR c IN SELECT v.id, v.branch_id, v.patient_id, b.timezone, (v.closed_at AT TIME ZONE b.timezone)::date AS closed_day,
                    k.scenario, k.days::integer AS k
               FROM public.visits v
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
               CROSS JOIN LATERAL (VALUES ('aftercare', v_set ->> 'aftercare'), ('kepuasan', v_set ->> 'kepuasan'), ('belum_jadwal', v_set ->> 'belum_jadwal'),
                                          ('rencana', CASE WHEN v_open THEN v_set ->> 'rencana' END), ('ulasan', CASE WHEN v_open AND v_review IS NOT NULL THEN '3' END)) k(scenario, days)
              WHERE v.tenant_id = t.tenant_id AND v.closed_at IS NOT NULL AND v.cancel_reason IS NULL AND k.days IS NOT NULL AND k.days <> 'false'
                AND (v.closed_at AT TIME ZONE b.timezone)::date + k.days::integer = (v_now AT TIME ZONE b.timezone)::date LOOP
      CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
      CONTINUE WHEN c.scenario = 'aftercare' AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e
                     WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id AND e.counted);
      CONTINUE WHEN c.scenario = 'kepuasan' AND public.promo_stopped(t.tenant_id, c.patient_id);
      CONTINUE WHEN c.scenario = 'ulasan' AND (NOT public.promo_allowed(t.tenant_id, c.patient_id)
        OR EXISTS (SELECT 1 FROM public.automation_occurrences x WHERE x.tenant_id = t.tenant_id AND x.scenario = 'ulasan' AND x.state = 'queued'
                      AND x.created_at > v_now - interval '12 months'
                      AND x.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))));
      CONTINUE WHEN c.scenario = 'rencana' AND NOT EXISTS (
        SELECT 1 FROM public.examinations e
          JOIN public.care_plans cp ON cp.tenant_id = e.tenant_id AND cp.state = 'active'
          JOIN public.plan_items pi ON pi.tenant_id = cp.tenant_id AND pi.plan_id = cp.id AND pi.removed_at IS NULL
                                    AND (cp.created_exam_id = e.id OR pi.examination_id = e.id)
         WHERE e.tenant_id = t.tenant_id AND e.visit_id = c.id
           AND coalesce((SELECT sum(si.quantity) FROM public.selection_items si WHERE si.tenant_id = pi.tenant_id AND si.plan_item_id = pi.id), 0) < pi.qty
           AND NOT EXISTS (SELECT 1 FROM public.invoice_lines il JOIN public.invoices i ON i.tenant_id = il.tenant_id AND i.id = il.invoice_id AND i.state = 'issued'
                            WHERE il.tenant_id = pi.tenant_id AND il.plan_item_id = pi.id));
      CONTINUE WHEN c.scenario = 'belum_jadwal' AND (
        EXISTS (SELECT 1 FROM public.visits v2 WHERE v2.tenant_id = t.tenant_id AND v2.cancel_reason IS NULL AND v2.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                 AND (v2.closed_at IS NULL OR v2.checked_in_at > (SELECT v3.checked_in_at FROM public.visits v3 WHERE v3.tenant_id = t.tenant_id AND v3.id = c.id)))
        OR EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = t.tenant_id AND ap.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                    AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap))
        OR NOT (EXISTS (SELECT 1 FROM public.consultation_controls cc WHERE cc.tenant_id = t.tenant_id AND cc.state = 'scheduled' AND cc.valid_until >= (v_now AT TIME ZONE c.timezone)::date
                           AND cc.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id))))
             OR EXISTS (SELECT 1 FROM public.control_visit_requests cr JOIN public.visits rv ON rv.tenant_id = cr.tenant_id AND rv.id = cr.visit_id
                         WHERE cr.tenant_id = t.tenant_id AND cr.closed_at IS NULL
                           AND rv.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id))))));
      v_today := (v_now AT TIME ZONE c.timezone)::date;
      IF c.scenario IN ('rencana','ulasan') THEN
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                        'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), CASE c.scenario WHEN 'rencana' THEN v_plan ELSE v_review END, v_now);
      ELSE
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, c.scenario, 'visit', c.id, c.patient_id, c.k, v_today, v_cap, NULL, c.timezone,
                                        'care_reminder', 'followup', c.id, CASE c.scenario WHEN 'kepuasan' THEN v_survey WHEN 'belum_jadwal' THEN v_control ELSE v_care END, v_now);
      END IF;
      v_n := v_n + 1;
    END LOOP;

    -- isi_ulang (rule 147): H-k before a handed cosmetic runs out: the days of supply in force on the day of handover, for each unit. Never a
    -- prescription item, a medicine or a device, and nothing without days of supply. Not a returned line -> ('promo', 'patient')
    v_k := (v_set ->> 'isi_ulang')::integer;
    IF v_open AND v_k IS NOT NULL THEN
      FOR c IN SELECT d.id, d.branch_id, d.patient_id, b.timezone, d.stock_item_id, d.handed_at, (d.handed_at AT TIME ZONE b.timezone)::date AS handed_day,
                      least(floor(r.days * d.quantity), 3650)::integer AS supply
                 FROM public.dispensings d
                 JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id
                 JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
                 CROSS JOIN LATERAL (SELECT x.days FROM public.stock_refill_days x WHERE x.tenant_id = d.tenant_id AND x.item_id = d.stock_item_id AND x.at <= d.handed_at
                                      ORDER BY x.at DESC, x.id DESC LIMIT 1) r
                WHERE d.tenant_id = t.tenant_id AND d.state = 'handed' AND d.prescription_item_id IS NULL AND d.patient_id IS NOT NULL AND r.days IS NOT NULL
                  AND public.stock_item_refillable(si)
                  AND NOT EXISTS (SELECT 1 FROM public.refunds r2 WHERE r2.tenant_id = d.tenant_id AND r2.state = 'paid' AND r2.returned_quantity IS NOT NULL
                                   AND r2.invoice_line_id = d.invoice_line_id) LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        -- a supply shorter than the notice: halfway through it, never on the day of the sale
        CONTINUE WHEN v_today <> c.handed_day + greatest(c.supply - v_k, (c.supply + 1) / 2, 1);
        -- bought again since (and kept): the later purchase has its own reminder; and never a second one for this purchase when SET-19 changes
        CONTINUE WHEN EXISTS (SELECT 1 FROM public.dispensings d2 WHERE d2.tenant_id = t.tenant_id AND d2.stock_item_id = c.stock_item_id AND d2.state = 'handed'
                                 AND d2.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, c.patient_id)))
                                 AND (d2.handed_at, d2.id) > (c.handed_at, c.id) AND d2.handed_at <= v_now
                                 AND NOT EXISTS (SELECT 1 FROM public.refunds r3 WHERE r3.tenant_id = d2.tenant_id AND r3.state = 'paid' AND r3.returned_quantity IS NOT NULL
                                                  AND r3.invoice_line_id = d2.invoice_line_id))
          OR EXISTS (SELECT 1 FROM public.automation_occurrences x WHERE x.tenant_id = t.tenant_id AND x.scenario = 'isi_ulang' AND x.source_id = c.id AND x.state = 'queued');
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'isi_ulang', 'dispensing', c.id, c.patient_id, v_k, v_today, v_cap, NULL,
                                        c.timezone, 'promo', 'patient', public.patient_canonical(t.tenant_id, c.patient_id), v_promo, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;

    -- ulang_tahun (when true): on the birth date's month / day in the registered branch's timezone (29 Feb → 28 Feb in a non-leap year),
    -- once a year (offset = the year) → ('promo', 'patient') with marketing consent
    IF v_open AND (v_set ->> 'ulang_tahun') = 'true' THEN
      FOR c IN SELECT pt.id, pt.registered_branch_id AS branch_id, b.timezone, pt.birth_date FROM public.patients pt
                 JOIN public.branches b ON b.tenant_id = pt.tenant_id AND b.id = pt.registered_branch_id
                WHERE pt.tenant_id = t.tenant_id AND NOT public.patient_is_merged(pt.tenant_id, pt.id)
                  AND extract(year FROM age((v_now AT TIME ZONE b.timezone)::date, pt.birth_date)) >= 18 LOOP
        v_today := (v_now AT TIME ZONE c.timezone)::date;
        CONTINUE WHEN NOT (extract(month FROM c.birth_date) = extract(month FROM v_today)
          AND (extract(day FROM c.birth_date) = extract(day FROM v_today)
               OR extract(month FROM c.birth_date) = 2 AND extract(day FROM c.birth_date) = 29 AND extract(day FROM v_today) = 28
                  AND extract(day FROM (v_today + 1)) = 1));
        CONTINUE WHEN (v_now AT TIME ZONE c.timezone)::time < time '07:00' OR (v_now AT TIME ZONE c.timezone)::time >= time '21:00';
        PERFORM public.automation_occur(t.tenant_id, c.branch_id, 'ulang_tahun', 'patient', c.id, c.id, extract(year FROM v_today)::integer,
                                        v_today, v_cap, NULL, c.timezone, 'promo', 'patient', c.id, v_birthday, v_now);
        v_n := v_n + 1;
      END LOOP;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('considered', v_n);
END
$$;--> statement-breakpoint

-- lost_patient_rows (on drizzle/0535_lost_patients.sql:24)
CREATE OR REPLACE FUNCTION public.lost_patient_rows(p_tenant uuid, p_as_of date, p_branch uuid, OUT patient_id uuid, OUT branch_id uuid, OUT day date, OUT visit_id uuid, OUT lost boolean) RETURNS SETOF record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH d AS (SELECT coalesce((public.setting_value_at('SET-22', NULL, ((p_as_of + 1)::timestamp AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = p_branch),
                      (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = p_tenant ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta')) - interval '1 microsecond') ->> 'tidak_datang')::integer, 90) AS days),
  v AS (SELECT public.patient_canonical(p_tenant, x.patient_id) AS cp, x.branch_id, public.tax_local_date(p_tenant, x.checked_in_at, x.branch_id) AS day, x.id, x.checked_in_at FROM public.visits x WHERE x.tenant_id = p_tenant AND x.cancel_reason IS NULL),
  w AS (SELECT DISTINCT ON (v.cp) v.cp, v.branch_id, v.day, v.id FROM v WHERE v.day > (p_as_of - interval '12 months')::date AND v.day <= p_as_of ORDER BY v.cp, v.day DESC, v.branch_id DESC, v.checked_in_at DESC)
  SELECT w.cp, w.branch_id, w.day, w.id, w.day <= p_as_of - d.days FROM w, d WHERE p_branch IS NULL OR w.branch_id = p_branch
$$;--> statement-breakpoint

-- lead_checked_in_visit (on drizzle/0107_leads.sql:249)
CREATE OR REPLACE FUNCTION public.lead_checked_in_visit(p_tenant uuid, p_cluster uuid[], p_branch uuid, p_visit uuid, p_appointment uuid, p_since timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT v.id FROM public.visits v
   WHERE v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.patient_id = ANY (p_cluster) AND v.branch_id = p_branch
     AND (p_visit IS NULL OR v.id = p_visit)
     AND (p_visit IS NOT NULL OR v.appointment_id = p_appointment OR v.checked_in_at >= p_since)
   ORDER BY (v.appointment_id = p_appointment) DESC NULLS LAST, v.checked_in_at DESC, v.id LIMIT 1
$$;--> statement-breakpoint

-- lost_followups_create (on drizzle/0625_appointment_ahead.sql:353)
CREATE OR REPLACE FUNCTION public.lost_followups_create(p_patients uuid[], p_to_bc boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_now timestamptz := clock_timestamp();
  v_branch uuid := a.branch_id;
  l record;
  v_id uuid;
  v_ids uuid[];
  v_bc uuid;
  v_step text;
  v_why text;
  v_made integer := 0;
  v_bcs integer := 0;
  v_left jsonb := '[]'::jsonb;
BEGIN
  IF a.role NOT IN ('owner','manager','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not make these follow-ups' USING ERRCODE = '42501';
  END IF;
  IF coalesce(cardinality(p_patients), 0) NOT BETWEEN 1 AND 200 OR p_to_bc IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  FOR v_id IN SELECT DISTINCT public.patient_canonical(a.tenant_id, x) FROM unnest(p_patients) x ORDER BY 1 LOOP
    SELECT r.* INTO l FROM (SELECT v.id AS visit_id, v.branch_id, v.checked_in_at FROM public.visits v WHERE v.tenant_id = a.tenant_id AND v.cancel_reason IS NULL AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_id)) ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1) r;
    -- another clinic's or another branch's patient is the same "not found"
    IF l.visit_id IS NULL OR a.role = 'manager' AND l.branch_id IS DISTINCT FROM v_branch THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
    END IF;
    v_ids := public.patient_cluster(a.tenant_id, v_id);
    v_why := CASE
      WHEN EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.patient_id = ANY (v_ids) AND f.state = 'open') THEN 'has_task'
      WHEN EXISTS (SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = a.tenant_id AND ap.patient_id = ANY (v_ids) AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)) THEN 'has_appointment'
      WHEN NOT EXISTS (SELECT 1 FROM public.lost_patient_rows(a.tenant_id, public.followup_branch_today(a.tenant_id, l.branch_id, v_now), NULL) r WHERE r.patient_id = v_id AND r.lost) THEN 'came_back'
      WHEN public.patient_contact_state(a.tenant_id, v_id) <> 'ok' THEN public.patient_contact_state(a.tenant_id, v_id)
      WHEN EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.patient_id = ANY (v_ids) AND f.rule_code = 'dormant' AND f.state = 'done' AND f.closed_at > v_now - interval '30 days') THEN 'just_called' END;
    IF v_why IS NOT NULL THEN
      v_left := v_left || jsonb_build_object('name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = v_id), 'why', v_why);
      CONTINUE;
    END IF;
    v_bc := CASE WHEN p_to_bc THEN public.followup_guiding_bc(a.tenant_id, v_id, NULL, NULL, l.branch_id, v_now) END;
    v_step := 'visit_' || replace(l.visit_id::text, '-', '');
    IF EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.rule_code = 'dormant' AND f.source_id = v_id AND f.step = v_step) THEN
      v_step := 'again_' || (SELECT count(*) + 1 FROM public.followups f WHERE f.tenant_id = a.tenant_id AND f.rule_code = 'dormant' AND f.source_id = v_id);
    END IF;
    v_made := v_made + public.followup_create(a.tenant_id, l.branch_id, v_id, 'dormant', 'patient', v_id, v_step, CASE WHEN v_bc IS NULL THEN 'cs' ELSE 'bc' END, v_bc, public.followup_branch_today(a.tenant_id, l.branch_id, v_now), v_now);
    v_bcs := v_bcs + (v_bc IS NOT NULL)::integer;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'followup', a.staff_id, 'success', 'lost_followups_created');
  RETURN jsonb_build_object('made', v_made, 'to_bc', v_bcs, 'left', v_left);
END
$$;--> statement-breakpoint

-- patient_is_new (on drizzle/0277_deposit_hold_terms.sql:198)
CREATE OR REPLACE FUNCTION public.patient_is_new(p_tenant uuid, p_patient uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT cardinality(c.ids) = 1 AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.patient_id = ANY (c.ids))
     AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = ANY (c.ids) AND p.opening_batch_id IS NOT NULL)
    FROM (SELECT public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)) AS ids) c
$$;--> statement-breakpoint

-- patient_source_now (on drizzle/0413_growth_review_repairs.sql:207)
CREATE OR REPLACE FUNCTION public.patient_source_now(p_tenant uuid, p_patient uuid, OUT source text, OUT basis text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  -- p_patient is canonical. What staff wrote down, else the first lead before the first visit, else the link of an online first booking; no row: not recorded.
  WITH c AS (SELECT public.patient_cluster(p_tenant, p_patient) AS ids)
  SELECT x.source, x.basis FROM (
    (SELECT s.source, 'recorded' AS basis, 1 AS o FROM c JOIN public.patient_sources s ON s.tenant_id = p_tenant AND s.patient_id = ANY (c.ids) AND s.state = 'active'
      ORDER BY (s.patient_id <> p_patient), s.recorded_at DESC LIMIT 1)
    UNION ALL
    (SELECT l.source, 'lead', 2 FROM c JOIN public.leads l ON l.tenant_id = p_tenant AND l.patient_id = ANY (c.ids)
      WHERE l.created_at <= coalesce((SELECT min(v.checked_in_at) FROM public.visits v WHERE v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.patient_id = ANY (c.ids)), 'infinity') ORDER BY l.created_at, l.id LIMIT 1)
    UNION ALL
    (SELECT CASE f.source WHEN 'situs-instagram' THEN 'instagram' WHEN 'situs-tiktok' THEN 'tiktok' WHEN 'situs-google' THEN 'google' WHEN 'situs-iklan' THEN 'ads' ELSE 'website' END, 'booking', 3
       FROM (SELECT ap.channel, ap.source, ap.created_at FROM c JOIN public.appointments ap ON ap.tenant_id = p_tenant AND ap.patient_id = ANY (c.ids)
                     -- 0667: as in K12, not the appointment that was undone with its arrival
                     AND NOT (ap.state = 'cancelled' AND ap.channel = 'walk_in' AND coalesce(ap.state_reason, '') = 'Kedatangan dibatalkan'
                              AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.patient_id = ap.patient_id AND v.cancelled_appointment_id = ap.id))
              ORDER BY ap.created_at, ap.id LIMIT 1) f
      WHERE f.channel = 'online' AND f.source LIKE 'situs%'
        -- 0413: a patient who was here before the booking did not come by it
        AND f.created_at <= coalesce((SELECT min(v.checked_in_at) FROM c JOIN public.visits v ON v.tenant_id = p_tenant AND v.cancel_reason IS NULL AND v.patient_id = ANY (c.ids)), 'infinity'))) x
   ORDER BY x.o LIMIT 1
$$;--> statement-breakpoint

-- report_k21 (on drizzle/0130_report_readers.sql:62)
CREATE OR REPLACE FUNCTION public.report_k21(p_as_of date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
  v_days integer;
  v_start date;
  v_tz text;
BEGIN
  IF p_as_of IS NULL THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: as_of' USING ERRCODE = '22023'; END IF;
  -- SET-22 in force at the END of the as-of local day (R3 161ff9b9 F3): the last instant before the next local midnight, in the tenant's
  -- day basis (tax_local_date: the scoped branch's timezone, else the tenant's first branch), never the session timezone; a version effective
  -- at that next midnight is the next day's.
  v_tz := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id),
                   (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id ORDER BY b.created_at, b.id LIMIT 1), 'Asia/Jakarta');
  v_days := coalesce((public.setting_value_at('SET-22', NULL, ((p_as_of + 1)::timestamp AT TIME ZONE v_tz) - interval '1 microsecond') ->> 'tidak_datang')::integer, 90);
  v_start := (p_as_of - interval '12 months')::date;
  RETURN (
    WITH v AS (SELECT public.patient_canonical(a.tenant_id, x.patient_id) AS cp, x.branch_id, public.tax_local_date(a.tenant_id, x.checked_in_at, x.branch_id) AS day
                 FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.cancel_reason IS NULL),
         w AS (SELECT DISTINCT ON (v.cp) v.cp, v.branch_id, v.day FROM v WHERE v.day > v_start AND v.day <= p_as_of
                ORDER BY v.cp, v.day DESC, v.branch_id DESC)
    SELECT jsonb_build_object('kpi', 'k21', 'as_of', p_as_of, 'branch_id', a.branch_id, 'dormant_days', v_days, 'read_at', clock_timestamp(),
      'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('patient', w.cp, 'branch_id', w.branch_id, 'day', w.day) ORDER BY w.cp)
                            FROM w WHERE a.branch_id IS NULL OR w.branch_id = a.branch_id), '[]'::jsonb)));
END
$$;--> statement-breakpoint

-- report_k28 (on drizzle/0389_report_wait_use.sql:8)
CREATE OR REPLACE FUNCTION public.report_k28(p_from date, p_to date, p_branch uuid DEFAULT NULL::uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN (
    WITH v AS (
      SELECT x.id, x.branch_id, x.checked_in_at, (x.checked_in_at AT TIME ZONE b.timezone)::date AS day,
             least((SELECT e.created_at FROM public.examinations e WHERE e.tenant_id = x.tenant_id AND e.visit_id = x.id),
                   (SELECT min(t.started_at) FROM public.treatment_executions t WHERE t.tenant_id = x.tenant_id AND t.visit_id = x.id)) AS care_at
        FROM public.visits x JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
       WHERE x.tenant_id = a.tenant_id AND x.cancel_reason IS NULL AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
         AND x.checked_in_at >= (p_from::timestamp AT TIME ZONE b.timezone) AND x.checked_in_at < ((p_to + 1)::timestamp AT TIME ZONE b.timezone))
    SELECT jsonb_build_object('kpi', 'k28', 'from', p_from, 'to', p_to, 'branch_id', a.branch_id, 'as_of', clock_timestamp(),
      'visits', coalesce(jsonb_agg(jsonb_build_object('branch_id', v.branch_id, 'day', v.day, 'checked_in_at', v.checked_in_at, 'care_at', v.care_at) ORDER BY v.checked_in_at, v.id), '[]'::jsonb))
      FROM v);
END
$$;--> statement-breakpoint

-- report_patient_return (on drizzle/0535_lost_patients.sql:125)
CREATE OR REPLACE FUNCTION public.report_patient_return(p_to date, p_branch uuid, p_by text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager'], p_branch);
  t uuid := a.tenant_id;
BEGIN
  IF p_to IS NULL OR p_to > (clock_timestamp() AT TIME ZONE 'Asia/Jayapura')::date OR coalesce(p_by, '') NOT IN ('performer','bc','service') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: return' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH v AS MATERIALIZED (SELECT x.id, public.patient_canonical(t, x.patient_id) AS cp, x.branch_id, x.checked_in_at, public.tax_local_date(t, x.checked_in_at, x.branch_id) AS day, coalesce(x.closed_at, x.checked_in_at + interval '12 hours') AS over_at FROM public.visits x WHERE x.tenant_id = t AND x.cancel_reason IS NULL AND x.checked_in_at >= (p_to - 272)::timestamp AT TIME ZONE 'UTC'),
    e AS MATERIALIZED (SELECT x.visit_id, public.treatment_performer_of(t, x.id) AS performer, cv.item_id FROM public.treatment_executions x JOIN v ON v.id = x.visit_id JOIN public.plan_items pi ON pi.tenant_id = t AND pi.id = x.plan_item_id
             JOIN public.catalog_versions cv ON cv.tenant_id = t AND cv.id = pi.catalog_version_id WHERE x.tenant_id = t AND x.state = 'finished' AND x.counted),
    k AS MATERIALIZED (
      SELECT DISTINCT e.visit_id, e.performer AS key FROM e WHERE p_by = 'performer'
      UNION SELECT x.visit_id, x.author_id FROM public.examinations x JOIN v ON v.id = x.visit_id WHERE p_by = 'performer' AND x.tenant_id = t AND x.state = 'signed'
      UNION SELECT v.id, public.commission_guiding_at(t, v.cp, v.over_at) FROM v WHERE p_by = 'bc' AND EXISTS (SELECT 1 FROM e WHERE e.visit_id = v.id)
      UNION SELECT DISTINCT e.visit_id, e.item_id FROM e WHERE p_by = 'service'),
    c AS (SELECT DISTINCT ON (k.key, v.cp) k.key, v.cp, v.day, v.branch_id FROM k JOIN v ON v.id = k.visit_id
           WHERE k.key IS NOT NULL AND v.day BETWEEN p_to - 269 AND p_to - 90 AND (a.branch_id IS NULL OR v.branch_id = a.branch_id)
             AND (p_by <> 'service' OR NOT EXISTS (SELECT 1 FROM public.treatment_executions o JOIN public.visits ov ON ov.tenant_id = t AND ov.id = o.visit_id
                                                    WHERE o.tenant_id = t AND o.counted AND o.state = 'finished' AND ov.patient_id = ANY (public.patient_cluster(t, v.cp)) AND ov.checked_in_at < v.checked_in_at))
           ORDER BY k.key, v.cp, v.day, v.checked_in_at),
    n AS (SELECT c.key, c.cp, x.id, x.day - c.day AS days FROM c LEFT JOIN LATERAL (SELECT v.id, v.day FROM v WHERE v.cp = c.cp AND v.day > c.day AND v.day <= c.day + 90 ORDER BY v.checked_in_at LIMIT 1) x ON true),
    g AS (SELECT n.key, count(*) AS seen, count(*) FILTER (WHERE n.days <= 30) AS d30, count(*) FILTER (WHERE n.days <= 60) AS d60, count(n.days) AS d90,
                 count(*) FILTER (WHERE n.id IS NOT NULL AND EXISTS (SELECT 1 FROM k WHERE k.visit_id = n.id AND k.key = n.key)) AS same FROM n GROUP BY 1)
    SELECT jsonb_build_object('from', p_to - 269, 'to', p_to - 90, 'rows', coalesce(jsonb_agg(jsonb_build_object('key', g.key, 'seen', g.seen, 'd30', g.d30, 'd60', g.d60, 'd90', g.d90, 'same', g.same,
        'name', CASE WHEN p_by = 'service' THEN (SELECT cv.name FROM public.catalog_versions cv WHERE cv.tenant_id = t AND cv.item_id = g.key AND cv.state IN ('active','superseded') ORDER BY cv.version DESC LIMIT 1) ELSE (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = t AND st.id = g.key) END)
        ORDER BY g.seen DESC, g.key), '[]'::jsonb)) FROM g);
END
$$;--> statement-breakpoint

-- quality_year (on drizzle/0397_quality_and_recap.sql:124)
CREATE OR REPLACE FUNCTION public.quality_year(p_branch uuid, p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.recap_actor(ARRAY['facility_head','manager','owner','admin_pusat','auditor'], p_branch);
BEGIN
  IF p_year IS NULL OR p_year NOT BETWEEN 2020 AND 2100 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'today', public.safety_today(a.tenant_id, a.branch_id), 'can_write', a.role IN ('facility_head','manager'),
    'results', coalesce((SELECT jsonb_agg(jsonb_build_object('indicator', x.indicator, 'period', x.period_on, 'version', x.version, 'observed', x.observed, 'met', x.met, 'respondents', x.respondents,
                   'recorded_name', s.display_name, 'recorded_as', x.recorded_as, 'recorded_at', x.recorded_at) ORDER BY x.period_on, x.indicator)
                 FROM (SELECT DISTINCT ON (r.indicator, r.period_on) r.* FROM public.quality_results r
                        WHERE r.tenant_id = a.tenant_id AND r.branch_id = a.branch_id AND r.period_on >= make_date(p_year, 1, 1) AND r.period_on < make_date(p_year + 1, 1, 1)
                        ORDER BY r.indicator, r.period_on, r.version DESC) x
                 JOIN public.staff s ON s.tenant_id = a.tenant_id AND s.id = x.recorded_by), '[]'::jsonb),
    'patients', (SELECT jsonb_build_array(count(DISTINCT v.cp) FILTER (WHERE v.m <= 6), count(DISTINCT v.cp) FILTER (WHERE v.m > 6))
                   FROM (SELECT public.patient_canonical(a.tenant_id, y.patient_id) AS cp, extract(month FROM y.checked_in_at AT TIME ZONE a.tz) AS m FROM public.visits y
                          WHERE y.tenant_id = a.tenant_id AND y.branch_id = a.branch_id AND y.cancel_reason IS NULL AND y.purpose IS DISTINCT FROM 'produk'
                            AND y.checked_in_at >= make_date(p_year, 1, 1)::timestamp AT TIME ZONE a.tz AND y.checked_in_at < make_date(p_year + 1, 1, 1)::timestamp AT TIME ZONE a.tz) v));
END
$$;--> statement-breakpoint

-- recap_activity (on drizzle/0397_quality_and_recap.sql:163)
CREATE OR REPLACE FUNCTION public.recap_activity(p_branch uuid, p_month date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.recap_actor(ARRAY['facility_head','records_officer','manager','owner','admin_pusat','auditor'], p_branch);
  t uuid := a.tenant_id;
  b uuid := a.branch_id;
  v_lo timestamptz;
  v_hi timestamptz;
  v_open boolean := a.role IN ('facility_head','records_officer');
  v_total integer; v_new integer;
  v_sex jsonb; v_age jsonb; v_arrival jsonb; v_treat jsonb; v_icd jsonb; v_inc jsonb; v_ref bigint;
BEGIN
  IF p_month IS NULL OR extract(day FROM p_month) <> 1 OR p_month NOT BETWEEN date '2020-01-01' AND public.safety_today(t, b) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  v_lo := p_month::timestamp AT TIME ZONE a.tz;
  v_hi := (p_month + interval '1 month') AT TIME ZONE a.tz;
  WITH v AS (
    SELECT x.id, x.checked_in_at, public.patient_canonical(t, x.patient_id) AS cp FROM public.visits x
     WHERE x.tenant_id = t AND x.branch_id = b AND x.cancel_reason IS NULL AND x.checked_in_at >= v_lo AND x.checked_in_at < v_hi AND x.purpose IS DISTINCT FROM 'produk'),
  f AS (
    SELECT p.sex, extract(year FROM age((v.checked_in_at AT TIME ZONE a.tz)::date, p.birth_date))::integer AS y,
           NOT EXISTS (SELECT 1 FROM unnest(public.patient_cluster(t, v.cp)) c(id) JOIN public.patients o ON o.tenant_id = t AND o.id = c.id WHERE o.opening_batch_id IS NOT NULL AND NOT o.opening_reversed)
           AND NOT EXISTS (SELECT 1 FROM public.visits e WHERE e.tenant_id = t AND e.branch_id = b AND e.cancel_reason IS NULL AND e.purpose IS DISTINCT FROM 'produk'
                              AND e.patient_id = ANY (public.patient_cluster(t, v.cp)) AND (e.checked_in_at, e.id) < (v.checked_in_at, v.id)) AS is_new
      FROM v JOIN public.patients p ON p.tenant_id = t AND p.id = v.cp)
  SELECT count(*), count(*) FILTER (WHERE f.is_new),
         jsonb_build_array(jsonb_build_object('key', 'female', 'n', count(*) FILTER (WHERE f.sex = 'female')), jsonb_build_object('key', 'male', 'n', count(*) FILTER (WHERE f.sex = 'male'))),
         (SELECT jsonb_agg(jsonb_build_object('key', g.lo || '-' || g.hi, 'n', (SELECT count(*) FROM f f2 WHERE f2.y BETWEEN g.lo AND g.hi)) ORDER BY g.lo)
            FROM (VALUES (0, 4), (5, 9), (10, 14), (15, 19), (20, 44), (45, 54), (55, 59), (60, 69), (70, 150)) g(lo, hi))
    INTO v_total, v_new, v_sex, v_age FROM f;
  v_arrival := jsonb_build_array(jsonb_build_object('key', 'new', 'n', v_new), jsonb_build_object('key', 'returning', 'n', v_total - v_new));
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', x.category, 'n', x.n) ORDER BY x.n DESC, x.category), '[]'::jsonb) INTO v_treat FROM (
    SELECT coalesce((SELECT c.category FROM public.catalog_versions c WHERE c.tenant_id = t AND c.item_id = public.package_plan_service(t, e.plan_item_id) AND c.state IN ('active','superseded')
                      ORDER BY c.version DESC LIMIT 1), 'none') AS category, count(*) AS n
      FROM public.treatment_executions e WHERE e.tenant_id = t AND e.branch_id = b AND e.state = 'finished' AND e.counted AND e.finished_at >= v_lo AND e.finished_at < v_hi GROUP BY 1) x;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', x.code, 'n', x.n) ORDER BY x.n DESC, x.code), '[]'::jsonb) INTO v_icd FROM (
    SELECT c.code, count(DISTINCT e.id) AS n
      FROM public.examinations e JOIN public.visits y ON y.tenant_id = e.tenant_id AND y.id = e.visit_id
      CROSS JOIN LATERAL (SELECT jsonb_array_elements_text(r.content -> 'icd10_codes') AS code FROM public.record_current(t, e.id) r WHERE jsonb_typeof(r.content -> 'icd10_codes') = 'array') c
     WHERE e.tenant_id = t AND e.branch_id = b AND e.state = 'signed' AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi
     GROUP BY c.code ORDER BY count(DISTINCT e.id) DESC, c.code LIMIT 10) x;
  SELECT count(*) INTO v_ref FROM public.medical_letters l WHERE l.tenant_id = t AND l.branch_id = b AND l.letter_type = 'rujukan' AND l.state = 'signed' AND l.signed_at >= v_lo AND l.signed_at < v_hi;
  SELECT jsonb_agg(jsonb_build_object('key', k.c, 'n', (SELECT count(*) FROM public.clinical_incidents i WHERE i.tenant_id = t AND i.branch_id = b AND i.classification = k.c
                                                           AND i.occurred_at >= v_lo AND i.occurred_at < v_hi)) ORDER BY k.o)
    INTO v_inc FROM unnest(ARRAY['sentinel','ktd','ktc','knc','kpc']) WITH ORDINALITY k(c, o);
  IF NOT v_open THEN
    v_sex := public.recap_hide(v_sex, true); v_age := public.recap_hide(v_age, true); v_arrival := public.recap_hide(v_arrival, true);
    v_treat := public.recap_hide(v_treat, false); v_icd := public.recap_hide(v_icd, false);
    IF a.role NOT IN ('owner','auditor') THEN -- these two read the register of incidents
      v_inc := public.recap_hide(v_inc, false);
    END IF;
    v_ref := CASE WHEN v_ref BETWEEN 1 AND 4 THEN NULL ELSE v_ref END;
  END IF;
  RETURN jsonb_build_object('role', a.role, 'today', public.safety_today(t, b), 'masked', NOT v_open, 'visits', v_total, 'arrival', v_arrival, 'sex', v_sex, 'age', v_age,
    'treatments', v_treat, 'diagnoses', v_icd, 'referrals', v_ref, 'incidents', v_inc);
END
$$;--> statement-breakpoint

-- report_lost_patients (on drizzle/0625_appointment_ahead.sql:405)
CREATE OR REPLACE FUNCTION public.report_lost_patients(p_as_of date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','manager','central_cs'], p_branch);
  t uuid := a.tenant_id;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_as_of IS NULL OR p_as_of > (v_now AT TIME ZONE 'Asia/Jayapura')::date THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: as_of' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH r AS MATERIALIZED (SELECT * FROM public.lost_patient_rows(t, p_as_of, a.branch_id)),
    l AS (SELECT r.*, public.patient_cluster(t, r.patient_id) AS ids FROM r WHERE r.lost),
    s AS (SELECT f.patient_id, sum(CASE WHEN f.kind = 'invoice' THEN f.amount ELSE -f.amount END)::bigint AS spent FROM public.report_sale_facts(t) f WHERE a.role <> 'central_cs' AND f.patient_id IS NOT NULL AND f.day <= p_as_of GROUP BY 1)
    SELECT jsonb_build_object('as_of', p_as_of, 'branch_id', a.branch_id, 'role', a.role, 'active', (SELECT count(*) FROM r), 'lost', (SELECT count(*) FROM l),
      'dormant_days', (SELECT coalesce((public.setting_value_at('SET-22', NULL, v_now) ->> 'tidak_datang')::integer, 90)),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', l.patient_id, 'name', p.full_name, 'mrn', p.mrn, 'last_on', l.day, 'branch', b.name, 'spent', s.spent, 'spent_known', a.role <> 'central_cs',
          'treatment', e.names, 'performer', coalesce(e.performer, (SELECT st.display_name FROM public.examinations x JOIN public.staff st ON st.tenant_id = t AND st.id = x.author_id WHERE x.tenant_id = t AND x.visit_id = l.visit_id ORDER BY x.created_at DESC LIMIT 1)),
          'sessions', (SELECT count(*) FROM public.packages k JOIN public.package_sessions z ON z.tenant_id = t AND z.package_id = k.id AND z.state = 'available' WHERE k.tenant_id = t AND k.patient_id = ANY (l.ids) AND k.state = 'active' AND public.package_ends_at(k) > v_now),
          'next_on', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = t AND ap.patient_id = ANY (l.ids) AND ap.state <> 'arrived' AND ap.ends_at > v_now AND public.appointment_live(ap)),
          'here_since', (SELECT max(v.checked_in_at) FROM public.visits v WHERE v.tenant_id = t AND v.cancel_reason IS NULL AND v.patient_id = ANY (l.ids) AND public.tax_local_date(t, v.checked_in_at, v.branch_id) > p_as_of),
          'task', (SELECT jsonb_build_object('id', f.id, 'due_on', f.due_on, 'who', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = t AND st.id = f.assignee_staff_id), 'queue', f.role_queue)
                     FROM public.followups f WHERE f.tenant_id = t AND f.patient_id = ANY (l.ids) AND f.state = 'open' ORDER BY f.due_on, f.id LIMIT 1),
          'called', (SELECT jsonb_build_object('on', f.closed_at, 'outcome', f.outcome) FROM public.followups f WHERE f.tenant_id = t AND f.patient_id = ANY (l.ids) AND f.rule_code = 'dormant' AND f.state = 'done' ORDER BY f.closed_at DESC LIMIT 1),
          'contact', public.patient_contact_state(t, l.patient_id),
          'bc', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = t AND st.id = public.followup_guiding_bc(t, l.patient_id, NULL, NULL, l.branch_id, v_now)))
          ORDER BY l.day DESC, l.patient_id)
        FROM l JOIN public.patients p ON p.tenant_id = t AND p.id = l.patient_id JOIN public.branches b ON b.tenant_id = t AND b.id = l.branch_id LEFT JOIN s ON s.patient_id = l.patient_id
        LEFT JOIN LATERAL (SELECT string_agg(DISTINCT cv.name, ', ') AS names, max(st.display_name) AS performer FROM public.treatment_executions x JOIN public.plan_items pi ON pi.tenant_id = t AND pi.id = x.plan_item_id
                             JOIN public.catalog_versions cv ON cv.tenant_id = t AND cv.id = pi.catalog_version_id JOIN public.staff st ON st.tenant_id = t AND st.id = public.treatment_performer_of(t, x.id)
                            WHERE x.tenant_id = t AND x.visit_id = l.visit_id AND x.state = 'finished' AND x.counted) e ON true), '[]'::jsonb)));
END
$$;--> statement-breakpoint

-- visits_today (on drizzle/0574_desk_day.sql:59)
CREATE OR REPLACE FUNCTION public.visits_today(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'now', clock_timestamp(), 'timezone', b.timezone, 'today', today,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'checked_in_at', v.checked_in_at, 'appointment_id', v.appointment_id, 'starts_at', ap.starts_at,
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'selection', v.selection, 'consent', v.consent, 'payment', v.payment,
               'preparation', v.preparation, 'treatment', v.treatment, 'dispensing', v.dispensing, 'blocker', v.blocker, 'closed_at', v.closed_at, 'left_reason', v.left_reason)
             ORDER BY coalesce(ap.starts_at, v.checked_in_at), v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id) -- T-042
        LEFT JOIN public.appointments ap ON ap.tenant_id = v.tenant_id AND ap.id = v.appointment_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = p_branch AND v.cancel_reason IS NULL
         AND (v.closed_at IS NULL OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb),
    'arrivals', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', ap.id, 'state', ap.state, 'starts_at', ap.starts_at, 'check_in_from', ap.starts_at - interval '2 hours',
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'service_name', cv.name)
             ORDER BY ap.starts_at, ap.id)
        FROM public.appointments ap
        JOIN public.patients pt ON pt.tenant_id = ap.tenant_id AND pt.id = public.patient_canonical(ap.tenant_id, ap.patient_id) -- T-042
        JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = p_branch AND ap.state IN ('booked','confirmed')
         AND (ap.starts_at AT TIME ZONE b.timezone)::date = today), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- queue_board (on drizzle/0067_patient_merges.sql:607)
CREATE OR REPLACE FUNCTION public.queue_board(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  d date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the queue' USING ERRCODE = '42501';
  END IF;
  b := public.queue_branch(a, p_branch);
  d := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object(
    'now', clock_timestamp(), 'timezone', b.timezone, 'today', d, 'branch_id', b.id,
    'tickets', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'number', public.queue_number(t), 'seq', t.seq, 'state', t.state, 'called_at', t.called_at,
               'room_id', t.room_id, 'room_name', r.name, 'visit_id', t.visit_id, 'kind', v.kind, 'patient_id', p.id,
               'patient_name', p.full_name, 'patient_mrn', p.mrn, 'created_at', t.created_at) ORDER BY t.seq)
        FROM public.queue_tickets t
        JOIN public.visits v ON v.tenant_id = t.tenant_id AND v.id = t.visit_id
        JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id) -- T-042
        LEFT JOIN public.rooms r ON r.tenant_id = t.tenant_id AND r.id = t.room_id
       WHERE t.tenant_id = a.tenant_id AND t.branch_id = b.id AND t.queue_date = d AND v.cancel_reason IS NULL), '[]'::jsonb),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name)
        FROM public.rooms r WHERE r.tenant_id = a.tenant_id AND r.branch_id = b.id AND r.is_active), '[]'::jsonb),
    'displays', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'label', x.label, 'created_at', x.created_at) ORDER BY x.created_at)
        FROM public.queue_displays x WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND x.revoked_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- complaint_visits (on drizzle/0257_complaint_rules.sql:486)
CREATE OR REPLACE FUNCTION public.complaint_visits(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  v_canon uuid := public.patient_canonical(a.tenant_id, p_patient);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = v_canon) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'on', x.day, 'branch_id', x.branch_id, 'branch_name', x.name, 'doctor_name', x.doctor) ORDER BY x.checked_in_at DESC, x.id)
    FROM (SELECT v.id, v.checked_in_at, (v.checked_in_at AT TIME ZONE b.timezone)::date AS day, b.id AS branch_id, b.name,
                 (SELECT s.display_name FROM public.examinations e JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.author_id
                   WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) AS doctor
            FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
           WHERE v.tenant_id = a.tenant_id AND v.cancel_reason IS NULL AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_canon))
           ORDER BY v.checked_in_at DESC, v.id LIMIT 50) x), '[]'::jsonb); -- lazy: the newest 50; older visits are reported without a visit
END
$$;--> statement-breakpoint

-- complaint_flag_options (on drizzle/0074_complaints.sql:599)
CREATE OR REPLACE FUNCTION public.complaint_flag_options(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_reader();
  b public.branches;
  today date;
BEGIN
  IF a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, coalesce(a.branch_id, p_branch));
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('role', a.role, 'branch_id', b.id, 'branch_name', b.name, 'visits', coalesce((
    SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'checked_in_at', v.checked_in_at)
                     ORDER BY v.checked_in_at, v.id)
      FROM public.visits v
      JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
     WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL
       AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- incident_patient_options (on drizzle/0227_safety_registers.sql:736)
CREATE OR REPLACE FUNCTION public.incident_patient_options(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.incident_reporter(p_branch);
BEGIN
  IF a.role NOT IN ('doctor','nurse','therapist','pharmacist','bc','facility_head','fo_cashier','records_officer','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not see patients here' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('patient_id', p.id, 'visit_id', v.id, 'name', p.full_name, 'mrn', p.mrn) ORDER BY lower(p.full_name), v.id)
    FROM public.visits v JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = v.patient_id
   WHERE v.tenant_id = a.tenant_id AND v.branch_id = a.branch_id AND v.cancel_reason IS NULL
     AND (v.checked_in_at AT TIME ZONE coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'Asia/Jakarta'))::date
         >= public.safety_today(a.tenant_id, a.branch_id) - 7), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- pemeriksaan_visits (on drizzle/0583_requests_end_with_visit.sql:306)
CREATE OR REPLACE FUNCTION public.pemeriksaan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pemeriksaan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL, 'intake_state', i.state,
               'exam_id', e.id, 'exam_state', e.state, 'author_id', e.author_id, 'author_name', au.display_name,
               'cautions', jsonb_array_length(public.exam_cautions(v.tenant_id, pt.id)))
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = e.tenant_id AND au.id = e.author_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today
              OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- pendampingan_visits (on drizzle/0583_requests_end_with_visit.sql:337)
CREATE OR REPLACE FUNCTION public.pendampingan_visits(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'bc' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Pendampingan' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('today', today, 'branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'kind', v.kind, 'service', public.visit_booked_names(v.tenant_id, v.id), 'purpose', v.purpose, 'checked_in_at', v.checked_in_at, 'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'intake', v.intake, 'doctor', v.doctor, 'closed', v.closed_at IS NOT NULL,
               'intake_id', i.id, 'intake_state', i.state, 'author_id', i.author_id, 'author_name', au.display_name)
             ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
        LEFT JOIN public.intakes i ON i.tenant_id = v.tenant_id AND i.visit_id = v.id
        LEFT JOIN public.staff au ON au.tenant_id = i.tenant_id AND au.id = i.author_id
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today
              OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- export_snapshot_read (on drizzle/0492_note_fields_observations.sql:425)
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at, 'purpose', v.purpose, 'cancel_reason', v.cancel_reason -- 0280, 0667
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = public.treatment_performer_of(te.tenant_id, te.id)),
        'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'note_fields', public.note_details_text(tn.details), 'observations', public.treatment_observations_json(te.tenant_id, te.id), 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    -- 0424: every version of the points and doses really given; a signed correction has its own reason and seal.
    'treatment_points', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', tp.execution_id, 'branch_id', tp.branch_id, 'patient_id', pv.patient_id, 'visit_id', tp.visit_id, 'version', tp.version, 'points', tp.points,
        'saved_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tp.tenant_id AND st.id = tp.saved_by), 'saved_as', tp.saved_as, 'saved_at', tp.saved_at,
        'reason', tp.reason, 'signed_at', tp.signed_at, 'content_hash', tp.content_hash
      ) ORDER BY tp.execution_id ASC, tp.version ASC)
      FROM public.treatment_points tp
      JOIN public.visits pv ON pv.tenant_id = tp.tenant_id AND pv.id = tp.visit_id
      WHERE tp.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0280: what each finished treatment used, as recorded: one row per material and batch. Bulk material is an estimate and has no batch.
    'treatment_materials', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'material', it.name, 'unit', it.unit,
        'amount', ml.quantity, 'batch_no', sb.batch_no, 'expiry', sb.expiry, 'estimated', ml.estimated
      ) ORDER BY te.finished_at ASC, te.id ASC, it.name ASC, sb.expiry ASC, ml.id ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      -- the rule of treatment_requests (0081), joined once for the whole clinic
      JOIN public.material_requests mr ON mr.tenant_id = te.tenant_id AND mr.branch_id = te.branch_id AND mr.visit_id = te.visit_id AND mr.state <> 'cancelled'
       AND (mr.id = te.material_request_id OR mr.plan_item_id = te.plan_item_id)
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions o WHERE o.tenant_id = mr.tenant_id AND o.material_request_id = mr.id AND o.id <> te.id)
      JOIN public.material_consumption_lines ml ON ml.tenant_id = mr.tenant_id AND ml.request_id = mr.id AND ml.quantity > 0
      JOIN (SELECT si.id, si.unit, lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
             WHERE si.tenant_id = v_tenant) it ON it.id = ml.item_id
      LEFT JOIN public.stock_batches sb ON sb.tenant_id = ml.tenant_id AND sb.id = ml.batch_id
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments_now y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$function$;--> statement-breakpoint

-- report_clinic_cancellations (on drizzle/0236_report_review_readers.sql): without the walk-in appointment that was undone with its arrival.
CREATE OR REPLACE FUNCTION public.report_clinic_cancellations(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.dashboard_actor(ARRAY['owner','admin_pusat','manager','finance','auditor'], p_branch);
BEGIN
  PERFORM public.subledger_period_ok(p_from, p_to);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'cause', x.cancel_cause, 'staff_id', x.state_changed_by, 'name', x.name, 'n', x.n)
                                    ORDER BY x.branch, x.n DESC, x.cancel_cause, x.name, x.state_changed_by)
    FROM (SELECT ap.branch_id, b.name AS branch, ap.cancel_cause, ap.state_changed_by, s.display_name AS name, count(*) AS n
            FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
            LEFT JOIN public.staff s ON s.tenant_id = ap.tenant_id AND s.id = ap.state_changed_by
           WHERE ap.tenant_id = a.tenant_id AND ap.cancel_cause IS NOT NULL AND (a.branch_id IS NULL OR ap.branch_id = a.branch_id)
             AND ap.starts_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC' AND ap.starts_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
             AND (ap.starts_at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to
             -- 0667: as in K12, not the appointment that was undone with its arrival
             AND NOT (ap.state = 'cancelled' AND ap.channel = 'walk_in' AND coalesce(ap.state_reason, '') = 'Kedatangan dibatalkan'
                AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = ap.tenant_id AND v.patient_id = ap.patient_id AND v.cancelled_appointment_id = ap.id))
           GROUP BY ap.branch_id, b.name, ap.cancel_cause, ap.state_changed_by, s.display_name) x), '[]'::jsonb);
END
$$;--> statement-breakpoint

-- invoice_visit (on drizzle/0611_outside_review_a.sql): a bill without a visit (a package paid at the counter) belongs to the first visit that really was one.
CREATE OR REPLACE FUNCTION public.invoice_visit(i invoices)
 RETURNS uuid
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(i.visit_id, (
    SELECT v.id FROM (SELECT b.timezone AS tz FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id) z CROSS JOIN public.visits v
     WHERE v.tenant_id = i.tenant_id AND v.patient_id = ANY (public.patient_cluster(i.tenant_id, public.patient_canonical(i.tenant_id, i.patient_id)))
       AND v.cancel_reason IS NULL
       AND v.checked_in_at >= date_trunc('day', i.issued_at AT TIME ZONE z.tz) AT TIME ZONE z.tz
       AND (v.checked_in_at < (date_trunc('day', i.issued_at AT TIME ZONE z.tz) + interval '1 day') AT TIME ZONE z.tz
            OR EXISTS (SELECT 1 FROM public.packages p JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id))
     ORDER BY v.checked_in_at, v.id LIMIT 1))
$function$;--> statement-breakpoint

-- letter_create (on drizzle/0663_letter_after_visit.sql): no letter for a cancelled arrival.
CREATE OR REPLACE FUNCTION public.letter_create(p_visit uuid, p_template_version uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.letter_actor();
  v public.visits;
  b public.branches;
  e public.examinations;
  tv public.document_template_versions;
  t public.document_templates;
  v_today date;
  v_visit_day date;
  v_body text;
  v_id uuid;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.cancel_reason IS NOT NULL THEN -- 0667: the patient was never here
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: arrival_cancelled' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches WHERE tenant_id = v.tenant_id AND id = v.branch_id;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  IF v.closed_at IS NOT NULL AND (v.closed_at AT TIME ZONE b.timezone)::date < v_today AND e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_closed' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO tv FROM public.document_template_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_template_version;
  SELECT * INTO t FROM public.document_templates x WHERE x.tenant_id = a.tenant_id AND x.id = tv.template_id;
  IF tv.id IS NULL OR tv.kind <> 'letter' OR tv.state <> 'active' OR t.state <> 'active' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: template not found' USING ERRCODE = 'P0002';
  END IF;
  IF e.id IS NOT NULL AND e.author_id <> a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the examining doctor writes a letter for this visit' USING ERRCODE = '42501';
  END IF;
  v_visit_day := (v.checked_in_at AT TIME ZONE b.timezone)::date;
  v_body := public.template_fill(tv.body, public.letter_values(v.tenant_id, v.id, a.staff_id));
  IF v_visit_day <> v_today AND position('{{kunjungan.tanggal}}' in tv.body) = 0 THEN
    v_body := v_body || E'\n\nTanggal kunjungan: ' || to_char(v_visit_day, 'DD-MM-YYYY');
  END IF;
  INSERT INTO public.medical_letters (tenant_id, branch_id, visit_id, patient_id, examination_id, template_version_id, letter_type, body, author_id)
  VALUES (v.tenant_id, v.branch_id, v.id, public.patient_canonical(v.tenant_id, v.patient_id), e.id, tv.id, t.letter_type, v_body, a.staff_id)
  RETURNING id INTO v_id;
  -- Used once (plan r2): later letters match no row and leave the version untouched.
  UPDATE public.document_template_versions SET used_at = clock_timestamp() WHERE tenant_id = tv.tenant_id AND id = tv.id AND used_at IS NULL;
  PERFORM public.audit_append('sign', 'medical_letter', v_id, 'success', 'letter_created');
  RETURN v_id;
END
$$;--> statement-breakpoint

-- letter_options (on drizzle/0663_letter_after_visit.sql): a cancelled arrival is not offered.
CREATE OR REPLACE FUNCTION public.letter_options(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.letter_actor();
  b public.branches;
  today date;
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN jsonb_build_object('branch_name', b.name,
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', v.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'checked_in_at', v.checked_in_at,
               'examined_by_other', EXISTS (SELECT 1 FROM public.examinations e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id <> a.staff_id))
               ORDER BY v.checked_in_at, v.id)
        FROM public.visits v
        JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
       WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL AND (p_visit IS NULL OR v.id = p_visit)
         AND (v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date = today OR (v.closed_at AT TIME ZONE b.timezone)::date = today)), '[]'::jsonb),
    'earlier', coalesce((
      SELECT jsonb_agg(jsonb_build_object('visit_id', r.id, 'patient_name', r.full_name, 'patient_mrn', r.mrn, 'checked_in_at', r.checked_in_at)
               ORDER BY r.checked_in_at DESC, r.id DESC)
        FROM (
          SELECT v.id, pt.full_name, pt.mrn, v.checked_in_at
            FROM public.visits v
            JOIN public.examinations e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.author_id = a.staff_id
            JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = public.patient_canonical(v.tenant_id, v.patient_id)
           WHERE v.tenant_id = a.tenant_id AND v.branch_id = b.id AND v.cancel_reason IS NULL
             AND (v.closed_at IS NOT NULL AND (v.closed_at AT TIME ZONE b.timezone)::date < today
                  OR v.closed_at IS NULL AND (v.checked_in_at AT TIME ZONE b.timezone)::date < today)
             AND (p_visit IS NOT NULL AND v.id = p_visit
                  OR p_visit IS NULL AND v.checked_in_at >= clock_timestamp() - interval '30 days')
           ORDER BY v.checked_in_at DESC, v.id DESC
           LIMIT 200
        ) r), '[]'::jsonb),
    'templates', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version_id', v.id, 'name', t.name, 'letter_type', t.letter_type) ORDER BY t.letter_type, t.name, t.id)
        FROM public.document_templates t
        JOIN public.document_template_versions v ON v.tenant_id = t.tenant_id AND v.template_id = t.id AND v.state = 'active'
       WHERE t.tenant_id = a.tenant_id AND t.kind = 'letter' AND t.state = 'active'), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- patient_search (on drizzle/0666_guardian_edits.sql): a cancelled arrival is no visit; the phone numbers are read once.
CREATE OR REPLACE FUNCTION public.patient_search(p_query text, p_filters jsonb, p_after uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  q text := btrim(coalesce(p_query, ''));
  raw_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
  norm_digits text;
  v_mrn text := public.patient_mrn_typed(p_query);
  f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_branch uuid;
  v_last text;
  v_visiting boolean;
  v_guardian boolean;
  v_after_name text;
  v_rows jsonb;
  v_phone uuid[] := '{}';
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(f) <> 'object' OR f - 'branch_id' - 'last_visit' - 'visiting_now' - 'has_guardian' <> '{}'::jsonb
     OR (f ? 'last_visit' AND coalesce(f ->> 'last_visit', '') NOT IN ('30d','90d','never'))
     OR (f ? 'visiting_now' AND jsonb_typeof(f -> 'visiting_now') <> 'boolean')
     OR (f ? 'has_guardian' AND jsonb_typeof(f -> 'has_guardian') <> 'boolean')
     OR (f ? 'branch_id' AND coalesce(f ->> 'branch_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     OR length(q) > 80 OR (length(q) = 1) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: search' USING ERRCODE = '22023';
  END IF;
  v_branch := (f ->> 'branch_id')::uuid;
  v_last := f ->> 'last_visit';
  v_visiting := coalesce((f ->> 'visiting_now')::boolean, false);
  v_guardian := coalesce((f ->> 'has_guardian')::boolean, false);
  v_now := clock_timestamp();
  INSERT INTO public.patient_search_log (tenant_id, staff_id, role, branch_id, searched_at) VALUES (a.tenant_id, a.staff_id, a.role, a.branch_id, v_now);
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 hour') > 200
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = a.tenant_id AND n.type = 'patient_search_abuse' AND n.subject_kind = 'staff'
                       AND n.subject_id = a.staff_id AND n.created_at > v_now - interval '1 hour') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, created_at)
    VALUES (a.tenant_id, 'patient_search_abuse', 'facility_head', a.branch_id, 'staff', a.staff_id, v_now);
  END IF;
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 minute') > 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_RATE_LIMITED');
  END IF;
  IF p_after IS NOT NULL THEN
    SELECT full_name INTO v_after_name FROM public.patients WHERE tenant_id = a.tenant_id AND id = p_after;
    IF v_after_name IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: after' USING ERRCODE = '22023';
    END IF;
  END IF;
  norm_digits := regexp_replace(raw_digits, '^0', '62');
  -- The numbers are read once and not once for each patient, as in queue_patient_search above.
  IF length(raw_digits) >= 6 THEN
    SELECT coalesce(array_agg(DISTINCT public.patient_canonical(c.tenant_id, c.patient_id)), '{}') INTO v_phone FROM public.contact_points c
     WHERE c.tenant_id = a.tenant_id AND c.kind = 'phone' AND (substr(c.value, 2) = norm_digits OR right(substr(c.value, 2), length(raw_digits)) = raw_digits);
  END IF;
  SELECT coalesce(jsonb_agg(r ORDER BY r ->> 'full_name', r ->> 'id'), '[]'::jsonb) INTO v_rows FROM (
    SELECT jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
             'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
             'registered_branch_id', p.registered_branch_id, 'registered_branch', rb.name,
             'open_visit_branch', (SELECT b.name FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
                                    WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.closed_at IS NULL AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)
                                    ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1),
             'last_visit_at', (SELECT max(v.checked_in_at) FROM public.visits v
                                WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.cancel_reason IS NULL AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)))
             || CASE WHEN v_guardian THEN jsonb_build_object('guardian', (SELECT jsonb_build_object('name', g.guardian_name, 'relation', g.relation) FROM public.guardians g
                                WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL ORDER BY g.created_at DESC, g.id DESC LIMIT 1)) ELSE '{}'::jsonb END AS r
      FROM public.patients p
      JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE p.tenant_id = a.tenant_id AND NOT public.patient_is_merged(p.tenant_id, p.id) -- T-042: survivors only, matched over the cluster
       AND (NOT v_guardian OR EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL))
       AND (q = '' OR v_guardian AND EXISTS (SELECT 1 FROM public.guardians g WHERE g.tenant_id = p.tenant_id AND g.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND g.ended_at IS NULL
                                               AND g.guardian_name ILIKE '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
            OR p.full_name ILIKE '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
            OR EXISTS (SELECT 1 FROM public.patients m WHERE m.tenant_id = p.tenant_id AND m.id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND m.mrn IN (upper(q), v_mrn))
            OR p.id = ANY (v_phone))
       AND (v_branch IS NULL OR p.registered_branch_id = v_branch)
       AND (NOT v_visiting OR EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.closed_at IS NULL
                                        AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)))
       AND (v_last IS NULL
            OR v_last = 'never' AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id)) AND v.cancel_reason IS NULL AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id))
            OR v_last IN ('30d','90d') AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = p.tenant_id AND v.patient_id = ANY (public.patient_cluster(p.tenant_id, p.id))
                                                     AND v.cancel_reason IS NULL AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, v.branch_id)
                                                     AND v.checked_in_at >= v_now - CASE v_last WHEN '30d' THEN interval '30 days' ELSE interval '90 days' END))
       AND (p_after IS NULL OR (p.full_name, p.id) > (v_after_name, p_after))
     ORDER BY p.full_name, p.id LIMIT 51) s;
  RETURN jsonb_build_object('ok', true, 'rows', (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (SELECT x FROM jsonb_array_elements(v_rows) x LIMIT 50) y),
                            'more', jsonb_array_length(v_rows) > 50);
END
$$;
