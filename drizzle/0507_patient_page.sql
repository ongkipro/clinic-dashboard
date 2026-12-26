-- wgrowt (VF-3, PR-70, PR-83, PR-9; U-11). Expand only.
-- Halaman Pasien: the page behind the aftercare link grows into one page per patient. Staff or an online booking make a link of their own (patient_pages) next to the link of
-- the aftercare message, so the page works without WhatsApp keys: the clinic hands over the link and a one-time code. On it: next appointments (confirm, move, cancel within
-- the limit of SET-10), sessions left, plan, products at home, aftercare, receipts, health questions before the visit, and a word to the clinic (patient_page_requests).
-- Limits: a new link ends the older one; staff can end it; another primary number or a merged record ends it. A DP is money: the page never decides one, it asks the clinic.
-- Nothing of a diagnosis, a photo or a note of staff is in it. Answers of the patient stay "not checked" until the intake of a visit is sent.
-- Constraints made wider: appointments (an appointment moved or cancelled by the patient has no staff name), aftercare_otp_sends (a send for a page).
-- Rollback: the older image shows aftercare links only and reads the wider rows as before.

CREATE TABLE "patient_pages" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"origin" text NOT NULL,
	"phone" text,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"code_hash" text,
	"code_by" text,
	"code_expires_at" timestamp with time zone,
	"code_attempts" smallint DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"session_hash" text,
	"session_expires_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"made_by" uuid,
	"made_as" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"ended_reason" text,
	CONSTRAINT "patient_pages_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_pages_token_key" UNIQUE("token_hash"),
	CONSTRAINT "patient_pages_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "patient_pages_check" CHECK ("patient_pages"."origin" in ('staff','booking') and ("patient_pages"."origin" = 'staff') = ("patient_pages"."made_by" is not null) and "patient_pages"."token_hash" ~ '^[0-9a-f]{64}$'
      and num_nonnulls("patient_pages"."code_hash", "patient_pages"."code_by", "patient_pages"."code_expires_at") in (0, 3) and ("patient_pages"."code_by" is null or "patient_pages"."code_by" in ('staff','booking','whatsapp'))
      and "patient_pages"."code_attempts" between 0 and 5 and ("patient_pages"."session_hash" is null) = ("patient_pages"."session_expires_at" is null) and "patient_pages"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and ("patient_pages"."ended_at" is null) = ("patient_pages"."ended_reason" is null) and ("patient_pages"."ended_reason" is null or "patient_pages"."ended_reason" in ('staff','new_link','number_changed')) and ("patient_pages"."ended_at" is null or "patient_pages"."session_hash" is null and "patient_pages"."code_hash" is null))
);
--> statement-breakpoint
CREATE TABLE "patient_page_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"appointment_id" uuid,
	"kind" text NOT NULL,
	"wish_on" date,
	"wish_part" text,
	"note" text,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"done_as" text,
	"answer" text,
	CONSTRAINT "patient_page_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_page_requests_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "patient_page_requests_check" CHECK ("patient_page_requests"."kind" in ('pindah','batal','tanya','keluhan') and ("patient_page_requests"."kind" in ('pindah','batal')) = ("patient_page_requests"."appointment_id" is not null)
      and ("patient_page_requests"."wish_part" is null or "patient_page_requests"."wish_part" in ('pagi','siang','sore')) and ("patient_page_requests"."kind" = 'pindah' or num_nonnulls("patient_page_requests"."wish_on", "patient_page_requests"."wish_part") = 0)
      and ("patient_page_requests"."note" is null or length(btrim("patient_page_requests"."note")) between 3 and 500) and ("patient_page_requests"."kind" in ('pindah','batal') or "patient_page_requests"."note" is not null)
      and num_nonnulls("patient_page_requests"."done_at", "patient_page_requests"."done_by", "patient_page_requests"."done_as") in (0, 3) and ("patient_page_requests"."answer" is null or "patient_page_requests"."done_at" is not null and length(btrim("patient_page_requests"."answer")) between 3 and 500)
      and "patient_page_requests"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "patient_previsit_answers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"checked_at" timestamp with time zone,
	"checked_by" uuid,
	"checked_as" text,
	"visit_id" uuid,
	CONSTRAINT "patient_previsit_answers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_previsit_answers_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "patient_previsit_answers_check" CHECK (jsonb_typeof("patient_previsit_answers"."answers") = 'object' and "patient_previsit_answers"."answers" <> '{}'::jsonb and pg_column_size("patient_previsit_answers"."answers") <= 16384
      and num_nonnulls("patient_previsit_answers"."checked_at", "patient_previsit_answers"."checked_by", "patient_previsit_answers"."checked_as", "patient_previsit_answers"."visit_id") in (0, 4) and "patient_previsit_answers"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "patient_pages" ADD CONSTRAINT "patient_pages_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_pages" ADD CONSTRAINT "patient_pages_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_pages" ADD CONSTRAINT "patient_pages_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_pages" ADD CONSTRAINT "patient_pages_made_by_fk" FOREIGN KEY ("tenant_id","made_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_pages" ADD CONSTRAINT "patient_pages_ended_by_fk" FOREIGN KEY ("tenant_id","ended_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_requests" ADD CONSTRAINT "patient_page_requests_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_requests" ADD CONSTRAINT "patient_page_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_requests" ADD CONSTRAINT "patient_page_requests_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_requests" ADD CONSTRAINT "patient_page_requests_appointment_fk" FOREIGN KEY ("tenant_id","branch_id","appointment_id") REFERENCES "public"."appointments"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_page_requests" ADD CONSTRAINT "patient_page_requests_done_by_fk" FOREIGN KEY ("tenant_id","done_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_previsit_answers" ADD CONSTRAINT "patient_previsit_answers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_previsit_answers" ADD CONSTRAINT "patient_previsit_answers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_previsit_answers" ADD CONSTRAINT "patient_previsit_answers_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_previsit_answers" ADD CONSTRAINT "patient_previsit_answers_checked_by_fk" FOREIGN KEY ("tenant_id","checked_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "patient_pages_one_open" ON "patient_pages" USING btree ("tenant_id","patient_id") WHERE "patient_pages"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "patient_pages_patient_idx" ON "patient_pages" USING btree ("tenant_id","patient_id","created_at");--> statement-breakpoint
CREATE INDEX "patient_page_requests_open_idx" ON "patient_page_requests" USING btree ("tenant_id","branch_id","created_at") WHERE "patient_page_requests"."done_at" is null;--> statement-breakpoint
CREATE INDEX "patient_page_requests_patient_idx" ON "patient_page_requests" USING btree ("tenant_id","patient_id","created_at");--> statement-breakpoint
CREATE INDEX "patient_previsit_answers_patient_idx" ON "patient_previsit_answers" USING btree ("tenant_id","patient_id","created_at");--> statement-breakpoint
ALTER TABLE public.patient_pages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.patient_page_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.patient_previsit_answers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.patient_pages, public.patient_page_requests, public.patient_previsit_answers FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_pages', 'tenant-shared', 'crm', '{}', 'patient_page_make, patient_page_end, patient_page_from_booking, patient_page_code_* (src/modules/crm/patient-page)', 'where the link was made'),
  ('public.patient_page_requests', 'tenant-shared', 'crm', '{}', 'patient_page_ask, patient_page_request_done (src/modules/crm/patient-page)', 'the branch that answers'),
  ('public.patient_previsit_answers', 'tenant-shared', 'clinical', '{}', 'patient_page_answers (src/modules/crm/patient-page)', 'the branch of the next appointment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_pages', 'never'), ('public.patient_page_requests', 'never'), ('public.patient_previsit_answers', 'never');--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('patient_page_request', 'Permintaan pasien dari Halaman Pasien', '{fo_cashier,central_cs,manager}', '{patient_page_request}', false);--> statement-breakpoint

-- Appointments changed by the patient herself: no staff member, never a made-up one.
ALTER TABLE public.appointments DROP CONSTRAINT appointments_created_as_check;--> statement-breakpoint
ALTER TABLE public.appointments ADD CONSTRAINT "appointments_created_as_check" CHECK (("appointments"."created_as" in ('owner','admin_pusat','manager','fo_cashier','central_cs') and "appointments"."created_by" is not null)
      or ("appointments"."created_as" = 'patient_online' and "appointments"."created_by" is null));--> statement-breakpoint
ALTER TABLE public.appointments DROP CONSTRAINT appointments_state_check;--> statement-breakpoint
ALTER TABLE public.appointments ADD CONSTRAINT "appointments_state_check" CHECK ("appointments"."state" in ('held','booked','confirmed','arrived','no_show','cancelled','rescheduled')
      and ("appointments"."state" = 'held') = ("appointments"."hold_until" is not null)
      and ("appointments"."state_reason" is null or "appointments"."state" in ('cancelled','rescheduled') and length(btrim("appointments"."state_reason")) between 3 and 500)
      and ("appointments"."state" <> 'cancelled' or "appointments"."state_reason" is not null)
      and ("appointments"."state" = 'rescheduled') = ("appointments"."rescheduled_to" is not null and "appointments"."rescheduled_to" <> "appointments"."id")
      and ("appointments"."state" in ('confirmed','arrived','no_show','cancelled','rescheduled')) = ("appointments"."state_changed_at" is not null)
      and ("appointments"."state" in ('confirmed','arrived','no_show','cancelled','rescheduled') or "appointments"."state_changed_by" is null)
      and ("appointments"."state" in ('held','booked','confirmed') or "appointments"."state_changed_by" is not null or "appointments"."state" in ('cancelled','rescheduled') and "appointments"."state_reason" like '%lewat Halaman Pasien%'));--> statement-breakpoint
ALTER TABLE public.aftercare_otp_sends ALTER COLUMN notice_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.aftercare_otp_sends ADD COLUMN page_id uuid;--> statement-breakpoint
ALTER TABLE public.aftercare_otp_sends ADD CONSTRAINT "aftercare_otp_sends_page_fk" FOREIGN KEY ("tenant_id","page_id") REFERENCES "public"."patient_pages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.aftercare_otp_sends ADD CONSTRAINT "aftercare_otp_sends_link_check" CHECK (num_nonnulls("aftercare_otp_sends"."notice_id", "aftercare_otp_sends"."page_id") = 1);--> statement-breakpoint

-- Guards: nothing is deleted; a link keeps whose it is and never comes back once ended; a request and an answer are finished once.
CREATE FUNCTION public.patient_page_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_free text[] := CASE TG_TABLE_NAME
    WHEN 'patient_pages' THEN '{code_hash,code_by,code_expires_at,code_attempts,locked_until,session_hash,session_expires_at,opened_at,ended_at,ended_by,ended_reason}'::text[]
    WHEN 'patient_page_requests' THEN '{done_at,done_by,done_as,answer}'::text[]
    ELSE '{checked_at,checked_by,checked_as,visit_id}'::text[] END;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'the history of a patient page is never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - v_free IS DISTINCT FROM to_jsonb(OLD) - v_free
     OR coalesce(to_jsonb(OLD) ->> 'ended_at', to_jsonb(OLD) ->> 'done_at', to_jsonb(OLD) ->> 'checked_at') IS NOT NULL) THEN
    RAISE EXCEPTION 'a finished row of a patient page never changes' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER patient_pages_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_pages FOR EACH ROW EXECUTE FUNCTION public.patient_page_guard();--> statement-breakpoint
ALTER TABLE public.patient_pages ENABLE ALWAYS TRIGGER patient_pages_guard;--> statement-breakpoint
CREATE TRIGGER patient_page_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_page_requests FOR EACH ROW EXECUTE FUNCTION public.patient_page_guard();--> statement-breakpoint
ALTER TABLE public.patient_page_requests ENABLE ALWAYS TRIGGER patient_page_requests_guard;--> statement-breakpoint
CREATE TRIGGER patient_previsit_answers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_previsit_answers FOR EACH ROW EXECUTE FUNCTION public.patient_page_guard();--> statement-breakpoint
ALTER TABLE public.patient_previsit_answers ENABLE ALWAYS TRIGGER patient_previsit_answers_guard;--> statement-breakpoint
CREATE TRIGGER patient_pages_no_truncate BEFORE TRUNCATE ON public.patient_pages FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_pages ENABLE ALWAYS TRIGGER patient_pages_no_truncate;--> statement-breakpoint
CREATE TRIGGER patient_page_requests_no_truncate BEFORE TRUNCATE ON public.patient_page_requests FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_page_requests ENABLE ALWAYS TRIGGER patient_page_requests_no_truncate;--> statement-breakpoint
CREATE TRIGGER patient_previsit_answers_no_truncate BEFORE TRUNCATE ON public.patient_previsit_answers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.patient_previsit_answers ENABLE ALWAYS TRIGGER patient_previsit_answers_no_truncate;--> statement-breakpoint

-- Another primary number: whoever holds the old phone no longer opens the page.
CREATE FUNCTION public.patient_page_number_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := coalesce(NEW.tenant_id, OLD.tenant_id);
  v_patient uuid := coalesce(NEW.patient_id, OLD.patient_id);
BEGIN
  UPDATE public.patient_pages g SET ended_at = clock_timestamp(), ended_by = public.app_staff_id(), ended_reason = 'number_changed', session_hash = NULL, session_expires_at = NULL, code_hash = NULL, code_by = NULL, code_expires_at = NULL
   WHERE g.tenant_id = v_tenant AND g.patient_id = v_patient AND g.ended_at IS NULL
     AND g.phone IS DISTINCT FROM (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = v_tenant AND cp.patient_id = v_patient AND cp.kind = 'phone' AND cp.is_primary);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_number_changed() FROM PUBLIC;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER contact_points_patient_page AFTER INSERT OR UPDATE OR DELETE ON public.contact_points DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.patient_page_number_changed();--> statement-breakpoint

-- Whose page a link opens: an aftercare link or a link of patient_pages. `whole`: the record is not merged into another and the phone is still the patient's.
CREATE FUNCTION public.patient_page_at(p_token_hash text, OUT kind text, OUT id uuid, OUT tenant_id uuid, OUT branch_id uuid, OUT patient_id uuid, OUT phone text, OUT expires_at timestamptz,
  OUT session_hash text, OUT session_expires_at timestamptz, OUT code_by text, OUT code_expires_at timestamptz, OUT locked_until timestamptz, OUT ended boolean, OUT whole boolean) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_primary text;
BEGIN
  SELECT 'aftercare', n.id, n.tenant_id, n.branch_id, n.patient_id, (SELECT o.contact_wa_id FROM public.outbound_messages o WHERE o.tenant_id = n.tenant_id AND o.id = n.outbound_id),
         n.expires_at, n.session_hash, n.session_expires_at, CASE WHEN n.otp_hash IS NOT NULL THEN 'whatsapp' END, n.otp_expires_at, n.otp_locked_until, false
    INTO kind, id, tenant_id, branch_id, patient_id, phone, expires_at, session_hash, session_expires_at, code_by, code_expires_at, locked_until, ended
    FROM public.aftercare_notice_of(p_token_hash) n WHERE n.id IS NOT NULL;
  IF id IS NULL THEN
    SELECT 'page', g.id, g.tenant_id, g.branch_id, g.patient_id, ltrim(g.phone, '+'), g.expires_at, g.session_hash, g.session_expires_at, g.code_by, g.code_expires_at, g.locked_until, g.ended_at IS NOT NULL
      INTO kind, id, tenant_id, branch_id, patient_id, phone, expires_at, session_hash, session_expires_at, code_by, code_expires_at, locked_until, ended
      FROM public.patient_pages g JOIN public.tenants_registry tr ON tr.id = g.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended')
     WHERE p_token_hash IS NOT NULL AND g.token_hash = p_token_hash;
  END IF;
  IF id IS NOT NULL THEN
    SELECT ltrim(cp.value, '+') INTO v_primary FROM public.contact_points cp WHERE cp.tenant_id = patient_page_at.tenant_id AND cp.patient_id = patient_page_at.patient_id AND cp.kind = 'phone' AND cp.is_primary;
    whole := public.patient_canonical(tenant_id, patient_id) = patient_id AND v_primary IS NOT DISTINCT FROM phone;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_at(text) FROM PUBLIC;--> statement-breakpoint

-- The page behind a verified session, for a command of the patient: locks the clinic, reads the link again and binds the clinic for the readers of its settings.
CREATE FUNCTION public.patient_page_session(p_token_hash text, p_session_hash text) RETURNS record
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the patient page is unbound' USING ERRCODE = '42501';
  END IF;
  g := public.patient_page_at(p_token_hash);
  IF g.id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || g.tenant_id::text, 0));
    g := public.patient_page_at(p_token_hash);
  END IF;
  IF g.id IS NULL OR g.ended OR NOT g.whole OR g.expires_at <= clock_timestamp() OR p_session_hash IS NULL OR g.session_hash IS DISTINCT FROM p_session_hash OR g.session_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: session' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('app.tenant_id', g.tenant_id::text, true);
  RETURN g;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_session(text, text) FROM PUBLIC;--> statement-breakpoint
-- The same with the right to change something: not while the clinic is stopped, and real data only behind its gate.
CREATE FUNCTION public.patient_page_writer(p_token_hash text, p_session_hash text) RETURNS record
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_session(p_token_hash, p_session_hash);
BEGIN
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the clinic cannot change this now' USING ERRCODE = '42501';
  END IF;
  PERFORM public.real_patient_gate_assert(g.tenant_id);
  RETURN g;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_writer(text, text) FROM PUBLIC;--> statement-breakpoint

-- What the patient may do with an appointment by herself: 'self' until the limit of SET-10 before the start; else why she asks the clinic.
CREATE FUNCTION public.patient_page_can(ap public.appointments, p_now timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN ap.state = 'held' THEN 'held'
              WHEN EXISTS (SELECT 1 FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held') THEN 'deposit'
              WHEN ap.starts_at - make_interval(hours => (public.deposit_setting(ap.branch_id, p_now)).cutoff_hours) < p_now THEN 'late'
              ELSE 'self' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_can(public.appointments, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- What stands on the page once it is open. The app has set app.tenant_id. No diagnosis, condition, photo, complaint text or note of staff.
CREATE FUNCTION public.patient_page_content(p_tenant uuid, p_patient uuid, p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_people uuid[] := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
  v_can_write boolean := public.tenant_capability('existing_appointment');
BEGIN
  RETURN jsonb_build_object(
    'name', (SELECT p.full_name FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'female', (SELECT p.sex = 'female' FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient),
    'can_write', v_can_write,
    'appointments', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at) FROM (
      SELECT ap.starts_at AS at, jsonb_build_object('id', ap.id, 'starts_at', ap.starts_at, 'timezone', b.timezone, 'service', v.name, 'branch', b.name, 'address', b.address, 'map_url', b.map_url,
               'state', ap.state, 'hold_until', ap.hold_until, 'can', public.patient_page_can(ap, p_now),
               'limit_hours', (public.deposit_setting(ap.branch_id, p_now)).cutoff_hours,
               'deposit', (SELECT jsonb_build_object('amount', d.amount, 'result', CASE WHEN EXISTS (SELECT 1 FROM public.deposit_claims c WHERE c.tenant_id = d.tenant_id AND c.deposit_id = d.id AND c.state = 'waiting') THEN 'waiting'
                             ELSE (public.deposit_change_result(ap, d, false, 'patient_online')).result END)
                             FROM public.booking_deposits d WHERE d.tenant_id = ap.tenant_id AND d.appointment_id = ap.id AND d.state = 'held'),
               'asked', (SELECT r.kind FROM public.patient_page_requests r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.done_at IS NULL ORDER BY r.created_at DESC LIMIT 1),
               'before', (SELECT jsonb_build_object('text', nullif(btrim(coalesce(v.before_text, '')), ''), 'days', v.before_days))) AS j
        FROM public.appointments ap JOIN public.branches b ON b.tenant_id = ap.tenant_id AND b.id = ap.branch_id
        JOIN public.catalog_versions v ON v.tenant_id = ap.tenant_id AND v.id = ap.catalog_version_id
       WHERE ap.tenant_id = p_tenant AND ap.patient_id = ANY (v_people) AND ap.state IN ('held','booked','confirmed') AND public.appointment_live(ap) AND ap.ends_at > p_now
       ORDER BY ap.starts_at LIMIT 10) x), '[]'::jsonb),
    'packages', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'left', s.n, 'until', public.package_last_day(pk)) ORDER BY pk.validity_end, pk.id)
        FROM public.packages pk JOIN public.catalog_versions cv ON cv.tenant_id = pk.tenant_id AND cv.id = pk.catalog_version_id
        CROSS JOIN LATERAL (SELECT count(*) AS n FROM public.package_sessions y WHERE y.tenant_id = pk.tenant_id AND y.package_id = pk.id AND y.state IN ('available','reserved')) s
       WHERE pk.tenant_id = p_tenant AND pk.patient_id = ANY (v_people) AND pk.state = 'active' AND s.n > 0 AND public.package_ends_at(pk) > p_now), '[]'::jsonb),
    -- the plan as the patient got it: names, how often and the week a stage begins; not what the doctor calls the condition
    'plan', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'stage', t.stage, 'qty', t.qty, 'kind', it.kind,
               'done', (SELECT count(*) FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.plan_item_id = t.id AND e.state = 'finished' AND e.counted),
               'from', CASE WHEN d.w ? t.stage::text THEN (c.created_at AT TIME ZONE b.timezone)::date + 7 * (d.w ->> t.stage::text)::integer END) ORDER BY c.created_at, t.stage, t.created_at, t.id)
        FROM public.care_plans c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        JOIN public.examinations ex ON ex.tenant_id = c.tenant_id AND ex.id = c.created_exam_id AND ex.state = 'signed'
        JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
        JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
        LEFT JOIN LATERAL (SELECT pd.stage_weeks AS w FROM public.plan_details pd WHERE pd.tenant_id = c.tenant_id AND pd.plan_id = c.id ORDER BY pd.recorded_at DESC, pd.id DESC LIMIT 1) d ON true
       WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (v_people) AND c.state = 'active' AND NOT public.consent_refused(t.tenant_id, t.plan_id, t.id) AND NOT public.plan_item_silent(t.tenant_id, t.id)), '[]'::jsonb),
    -- what she was handed in the last half year, the newest of each product: the words of its label
    'products', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (d.stock_item_id) d.handed_at AS at, cv.name, jsonb_build_object('name', cv.name, 'on', public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), 'use', coalesce(pi.signa, nullif(btrim(coalesce(si.patient_use, '')), '')),
               'external', d.external_use, 'compounded', m.id IS NOT NULL, 'storage', coalesce(m.storage, si.storage),
               'until', coalesce(m.use_by, (SELECT min(b.expiry) FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id))) AS j
        FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
        JOIN LATERAL (SELECT c.name FROM public.catalog_versions c WHERE c.tenant_id = si.tenant_id AND c.item_id = si.catalog_item_id ORDER BY c.state = 'active' DESC, c.version DESC LIMIT 1) cv ON true
        LEFT JOIN public.prescription_items pi ON pi.tenant_id = d.tenant_id AND pi.id = d.prescription_item_id
        LEFT JOIN LATERAL public.dispensing_compounding(d) m ON true
       WHERE d.tenant_id = p_tenant AND d.patient_id = ANY (v_people) AND d.state = 'handed' AND d.handed_at > p_now - interval '180 days'
       ORDER BY d.stock_item_id, d.handed_at DESC) x), '[]'::jsonb),
    'aftercare', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC, x.name) FROM (
      SELECT DISTINCT ON (cv.item_id) v.checked_in_at AS at, cv.name, jsonb_build_object('name', cv.name, 'aftercare', cv.aftercare_text, 'on', (v.checked_in_at AT TIME ZONE b.timezone)::date) AS j
        FROM public.aftercare_notices n JOIN public.visits v ON v.tenant_id = n.tenant_id AND v.id = n.visit_id JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
        CROSS JOIN LATERAL unnest(n.catalog_version_ids) i(v) JOIN public.catalog_versions cv ON cv.tenant_id = n.tenant_id AND cv.id = i.v
       WHERE n.tenant_id = p_tenant AND n.patient_id = ANY (v_people) AND v.checked_in_at > p_now - interval '90 days'
       ORDER BY cv.item_id, v.checked_in_at DESC) x), '[]'::jsonb),
    'receipts', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.issued_at AS at, jsonb_build_object('id', r.id, 'number', r.number, 'total', r.total, 'at', r.issued_at, 'timezone', b.timezone, 'branch', b.name, 'body', r.body, 'void', i.state = 'void') AS j
        FROM public.receipts r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
       WHERE r.tenant_id = p_tenant AND i.patient_id = ANY (v_people) ORDER BY r.issued_at DESC LIMIT 10) x), '[]'::jsonb),
    'answers', (SELECT jsonb_build_object('answers', a.answers, 'at', a.created_at, 'checked', a.checked_at IS NOT NULL) FROM public.patient_previsit_answers a WHERE a.tenant_id = p_tenant AND a.patient_id = ANY (v_people) ORDER BY a.created_at DESC, a.id DESC LIMIT 1),
    'requests', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT r.created_at AS at, jsonb_build_object('id', r.id, 'kind', r.kind, 'note', r.note, 'wish_on', r.wish_on, 'wish_part', r.wish_part, 'at', r.created_at, 'done', r.done_at IS NOT NULL, 'answer', r.answer) AS j
        FROM public.patient_page_requests r WHERE r.tenant_id = p_tenant AND r.patient_id = ANY (v_people) AND (r.done_at IS NULL OR r.done_at > p_now - interval '30 days') ORDER BY r.created_at DESC LIMIT 10) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_content(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- The page of a link. Before the code: clinic, branch and the last four digits only, as the aftercare link (0111). An aftercare link whose phone or record changed shows
-- its own aftercare as before and nothing else.
CREATE FUNCTION public.patient_page_view(p_token_hash text, p_session_hash text, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_out jsonb;
  v_set jsonb;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the patient page is unbound' USING ERRCODE = '42501';
  END IF;
  g := public.patient_page_at(p_token_hash);
  IF g.id IS NULL THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;
  v_set := public.followup_setting(g.tenant_id, 'SET-1', v_now);
  IF g.kind = 'aftercare' THEN
    v_out := public.aftercare_link_lookup(p_token_hash, p_session_hash, p_now) || jsonb_build_object('code_by', 'whatsapp', 'can_send', true);
  ELSE
    v_out := jsonb_build_object('clinic_name', coalesce(nullif(btrim(v_set ->> 'nama'), ''), (SELECT t.legal_name FROM public.tenants t WHERE t.id = g.tenant_id)),
      'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = g.tenant_id AND b.id = g.branch_id), 'accent', v_set ->> 'aksen',
      'masked_phone', CASE WHEN g.phone IS NULL THEN NULL ELSE '•••• ' || right(g.phone, 4) END,
      'can_send', g.phone IS NOT NULL AND (public.patient_page_route(g.tenant_id, g.branch_id)).number_id IS NOT NULL, 'code_by', g.code_by,
      'state', CASE WHEN g.ended OR NOT g.whole THEN 'ended' WHEN g.expires_at <= v_now THEN 'link_expired'
                    WHEN p_session_hash IS NOT NULL AND g.session_hash = p_session_hash AND g.session_expires_at > v_now THEN 'verified'
                    WHEN g.locked_until > v_now THEN 'otp_locked' WHEN g.code_expires_at > v_now THEN 'otp_sent' ELSE 'ready' END);
  END IF;
  v_out := v_out || jsonb_build_object('contact', (SELECT b.whatsapp_number FROM public.branches b WHERE b.tenant_id = g.tenant_id AND b.whatsapp_number IS NOT NULL ORDER BY (b.id = g.branch_id) DESC, b.created_at, b.id LIMIT 1));
  IF v_out ->> 'state' = 'verified' AND g.whole THEN
    PERFORM set_config('app.tenant_id', g.tenant_id::text, true);
    v_out := v_out || jsonb_build_object('page', public.patient_page_content(g.tenant_id, g.patient_id, v_now));
    PERFORM set_config('app.tenant_id', '', true);
  END IF;
  RETURN v_out;
END
$$;--> statement-breakpoint

-- The number and the approved template that send a code for this branch, as outbound_enqueue_do picks them (0109).
CREATE FUNCTION public.patient_page_route(p_tenant uuid, p_branch uuid, OUT waba_id uuid, OUT number_id uuid, OUT template_name text, OUT template_language text) RETURNS record
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT n.waba_id, n.id, t.name, t.language FROM public.wa_templates t JOIN public.wa_numbers n ON n.tenant_id = t.tenant_id AND n.waba_id = t.waba_id
   WHERE t.tenant_id = p_tenant AND t.name = 'kode_otp' AND t.status = 'approved' AND t.category = 'authentication' AND public.inbox_can_send(p_tenant, n.waba_id, n.id)
   ORDER BY (n.branch_id IS NOT DISTINCT FROM p_branch) DESC, (n.branch_id IS NULL) DESC, t.language = 'id' DESC, n.added_at, n.id, t.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_route(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_view(text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_view(text, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- A code by WhatsApp for either link, with the limits of the aftercare link (three in ten minutes per phone, ten a minute per address).
CREATE FUNCTION public.patient_page_code_send(p_token_hash text, p_code_hash text, p_ip_hash text, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record;
  w record;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_reason text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the patient page is unbound' USING ERRCODE = '42501';
  END IF;
  g := public.patient_page_at(p_token_hash);
  IF g.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  ELSIF g.kind = 'aftercare' THEN
    RETURN public.aftercare_otp_send(p_token_hash, p_code_hash, p_ip_hash, p_now);
  END IF;
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' OR p_ip_hash IS NULL OR p_ip_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: otp' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || g.tenant_id::text, 0));
  g := public.patient_page_at(p_token_hash);
  IF g.ended OR NOT g.whole THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ended');
  ELSIF g.phone IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'number_not_sending');
  END IF;
  SELECT * INTO w FROM public.patient_page_route(g.tenant_id, g.branch_id);
  v_reason := CASE
    WHEN g.expires_at <= v_now THEN 'link_expired'
    WHEN g.locked_until > v_now THEN 'otp_locked'
    WHEN (SELECT count(*) FROM public.aftercare_otp_sends s WHERE s.tenant_id = g.tenant_id AND s.phone = g.phone AND s.outcome = 'sent' AND s.sent_at > v_now - interval '10 minutes') >= 3
      OR (SELECT count(*) FROM public.aftercare_otp_sends s WHERE s.ip_hash = p_ip_hash AND s.outcome = 'sent' AND s.sent_at > v_now - interval '1 minute') >= 10 THEN 'rate_limited'
    WHEN w.number_id IS NULL THEN 'number_not_sending' END;
  INSERT INTO public.aftercare_otp_sends (tenant_id, page_id, phone, ip_hash, outcome, sent_at) VALUES (g.tenant_id, g.id, g.phone, p_ip_hash, coalesce(v_reason, 'sent'), v_now);
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', v_reason);
  END IF;
  UPDATE public.patient_pages SET code_hash = p_code_hash, code_by = 'whatsapp', code_expires_at = v_now + interval '5 minutes', code_attempts = 0 WHERE tenant_id = g.tenant_id AND id = g.id;
  RETURN jsonb_build_object('ok', true, 'tenant_id', g.tenant_id, 'to', g.phone, 'template_name', w.template_name, 'template_language', w.template_language,
    'meta_waba_id', (SELECT x.meta_waba_id FROM public.waba_accounts x WHERE x.tenant_id = g.tenant_id AND x.id = w.waba_id),
    'phone_number_id', (SELECT x.phone_number_id FROM public.wa_numbers x WHERE x.tenant_id = g.tenant_id AND x.id = w.number_id),
    'encrypted_token', (SELECT x.encrypted_token FROM public.token_vault x WHERE x.tenant_id = g.tenant_id AND x.waba_id = w.waba_id AND x.revoked_at IS NULL),
    'keys', (SELECT coalesce(jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped, 'is_current', k.is_current) ORDER BY k.version), '[]'::jsonb) FROM public.tenant_data_keys k WHERE k.tenant_id = g.tenant_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_code_send(text, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_code_send(text, text, text, timestamptz) TO clinic_app;--> statement-breakpoint

-- The code opens the page once: 30 minutes for a code by WhatsApp (it is asked again at any time), 7 days on that phone for a code the clinic or the booking gave.
CREATE FUNCTION public.patient_page_code_check(p_token_hash text, p_code_hash text, p_session_hash text, p_now timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g public.patient_pages;
  x record;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the patient page is unbound' USING ERRCODE = '42501';
  END IF;
  x := public.patient_page_at(p_token_hash);
  IF x.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found');
  ELSIF x.kind = 'aftercare' THEN
    RETURN public.aftercare_otp_verify(p_token_hash, p_code_hash, p_session_hash, p_now) || jsonb_build_object('seconds', 1800);
  END IF;
  IF p_code_hash IS NULL OR p_code_hash !~ '^[0-9a-f]{64}$' OR p_session_hash IS NULL OR p_session_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: otp' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || x.tenant_id::text, 0));
  x := public.patient_page_at(p_token_hash);
  SELECT * INTO g FROM public.patient_pages q WHERE q.tenant_id = x.tenant_id AND q.id = x.id FOR UPDATE;
  IF x.ended OR NOT x.whole THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'ended');
  ELSIF g.expires_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'link_expired');
  ELSIF g.locked_until > v_now THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'otp_locked');
  ELSIF g.code_hash IS NULL OR g.code_expires_at <= v_now THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'otp_expired');
  ELSIF g.code_hash <> p_code_hash THEN
    IF g.code_attempts >= 4 THEN
      UPDATE public.patient_pages SET code_attempts = 5, locked_until = v_now + interval '15 minutes', code_hash = NULL, code_by = NULL, code_expires_at = NULL WHERE tenant_id = g.tenant_id AND id = g.id;
      RETURN jsonb_build_object('ok', false, 'reason', 'otp_locked', 'attempts_remaining', 0);
    END IF;
    UPDATE public.patient_pages SET code_attempts = g.code_attempts + 1 WHERE tenant_id = g.tenant_id AND id = g.id;
    RETURN jsonb_build_object('ok', false, 'reason', 'otp_invalid', 'attempts_remaining', 4 - g.code_attempts);
  END IF;
  UPDATE public.patient_pages SET code_hash = NULL, code_by = NULL, code_expires_at = NULL, code_attempts = 0, opened_at = coalesce(opened_at, v_now), session_hash = p_session_hash,
         session_expires_at = least(expires_at, v_now + CASE WHEN g.code_by = 'whatsapp' THEN interval '30 minutes' ELSE interval '7 days' END) WHERE tenant_id = g.tenant_id AND id = g.id;
  RETURN jsonb_build_object('ok', true, 'seconds', CASE WHEN g.code_by = 'whatsapp' THEN 1800 ELSE 604800 END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_code_check(text, text, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_code_check(text, text, text, timestamptz) TO clinic_app;--> statement-breakpoint
-- "Tutup Halaman" on a borrowed phone.
CREATE FUNCTION public.patient_page_leave(p_token_hash text, p_session_hash text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_session(p_token_hash, p_session_hash);
BEGIN
  IF g.kind = 'page' THEN
    UPDATE public.patient_pages SET session_hash = NULL, session_expires_at = NULL WHERE tenant_id = g.tenant_id AND id = g.id;
  ELSE
    UPDATE public.aftercare_notices SET session_hash = NULL, session_expires_at = NULL WHERE tenant_id = g.tenant_id AND id = g.id;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_leave(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_leave(text, text) TO clinic_app;--> statement-breakpoint

-- One appointment of the patient of this page, still ahead, for a change by herself.
CREATE FUNCTION public.patient_page_appointment(p_tenant uuid, p_patient uuid, p_appointment uuid) RETURNS public.appointments
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ap public.appointments;
BEGIN
  PERFORM public.booking_expire_holds(p_tenant);
  SELECT * INTO ap FROM public.appointments x WHERE x.tenant_id = p_tenant AND x.id = p_appointment AND x.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  ELSIF ap.state NOT IN ('booked','confirmed') OR ap.starts_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  RETURN ap;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_appointment(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.patient_page_event(ap public.appointments, p_type text, p_extra jsonb) RETURNS void
LANGUAGE sql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
  INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (ap.tenant_id, ap.branch_id, p_type, 'appointment', ap.id, jsonb_build_object('appointment_id', ap.id, 'branch_id', ap.branch_id, 'patient_id', ap.patient_id) || p_extra)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_event(public.appointments, text, jsonb) FROM PUBLIC;--> statement-breakpoint

-- "Saya Datang". A second press finds it done.
CREATE FUNCTION public.patient_page_confirm(p_token_hash text, p_session_hash text, p_appointment uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments := public.patient_page_appointment(g.tenant_id, g.patient_id, p_appointment);
BEGIN
  IF ap.state = 'booked' THEN
    UPDATE public.appointments SET state = 'confirmed', state_changed_at = clock_timestamp() WHERE tenant_id = ap.tenant_id AND id = ap.id;
    PERFORM public.patient_page_event(ap, 'AppointmentConfirmed', '{}'::jsonb);
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_confirm(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_confirm(text, text, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.patient_page_cancel(p_token_hash text, p_session_hash text, p_appointment uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments := public.patient_page_appointment(g.tenant_id, g.patient_id, p_appointment);
  v_can text := public.patient_page_can(ap, clock_timestamp());
BEGIN
  IF v_can <> 'self' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: ask_%', v_can USING ERRCODE = '55000';
  END IF;
  PERFORM public.appointment_release(ap);
  UPDATE public.appointments SET state = 'cancelled', state_reason = 'Dibatalkan pasien lewat Halaman Pasien', state_changed_at = clock_timestamp(),
         cancel_cause = CASE WHEN public.appointment_clinic_cause(ap, false, NULL) IS NOT NULL THEN 'clinic' END WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.patient_page_event(ap, 'AppointmentCancelled', '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_cancel(text, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_cancel(text, text, uuid) TO clinic_app;--> statement-breakpoint

-- The version of the booked service that is offered at its branch now, as Ubah Jadwal (appointment_reschedule).
CREATE FUNCTION public.patient_page_version(ap public.appointments) RETURNS public.catalog_versions
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT n.* FROM public.catalog_versions c JOIN public.catalog_versions n ON n.tenant_id = c.tenant_id AND n.item_id = c.item_id AND n.state = 'active'
   WHERE c.tenant_id = ap.tenant_id AND c.id = ap.catalog_version_id AND n.treatment_min IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.tenant_id = n.tenant_id AND bs.branch_id = ap.branch_id AND bs.item_id = n.item_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_version(public.appointments) FROM PUBLIC;--> statement-breakpoint
-- Free times of one day for a move, with the notice and horizon of the online booking (SET-16). `same`: with the person she booked.
CREATE FUNCTION public.patient_page_slots(p_token_hash text, p_session_hash text, p_appointment uuid, p_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments := public.patient_page_appointment(g.tenant_id, g.patient_id, p_appointment);
  v public.catalog_versions := public.patient_page_version(ap);
  b public.branches;
  v_set jsonb;
  v_now timestamptz := clock_timestamp();
  v_at timestamptz;
  v_len interval;
  p record;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF public.patient_page_can(ap, v_now) <> 'self' OR v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN v.id IS NULL THEN 'service_gone' ELSE 'ask_' || public.patient_page_can(ap, v_now) END USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = ap.tenant_id AND x.id = ap.branch_id;
  v_set := public.setting_value_at('SET-16', b.id, v_now);
  IF p_date IS NULL OR p_date < (v_now AT TIME ZONE b.timezone)::date OR p_date > (v_now AT TIME ZONE b.timezone)::date + coalesce((v_set ->> 'horizon')::integer, 30) THEN
    RETURN v_out;
  END IF;
  v_len := make_interval(mins => public.booking_minutes(v));
  BEGIN
    PERFORM public.appointment_release(ap);
    FOR i IN 0..63 LOOP
      v_at := (p_date::timestamp + time '06:00' + i * interval '15 minutes') AT TIME ZONE b.timezone;
      CONTINUE WHEN v_at = ap.starts_at OR v_at < v_now + make_interval(hours => coalesce((v_set ->> 'batas')::integer, 2));
      SELECT * INTO p FROM public._public_booking_pick(ap.tenant_id, b.id, v.id, v_at, v_at + v_len, ap.performer_staff_id);
      IF NOT FOUND THEN
        SELECT * INTO p FROM public._public_booking_pick(ap.tenant_id, b.id, v.id, v_at, v_at + v_len, NULL);
        CONTINUE WHEN NOT FOUND;
      END IF;
      v_out := v_out || jsonb_build_object('starts_at', v_at, 'time', to_char(v_at AT TIME ZONE b.timezone, 'HH24.MI'), 'same', p.staff_id = ap.performer_staff_id);
    END LOOP;
    RAISE EXCEPTION 'undo' USING ERRCODE = 'MV001'; -- the list stays, the release does not
  EXCEPTION WHEN SQLSTATE 'MV001' THEN
    NULL;
  END;
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_slots(text, text, uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_slots(text, text, uuid, date) TO clinic_app;--> statement-breakpoint
-- Moves the appointment: the old one points to the new one, as Ubah Jadwal. Pressed twice: the second answer is the first.
CREATE FUNCTION public.patient_page_move(p_token_hash text, p_session_hash text, p_appointment uuid, p_start timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments;
  v public.catalog_versions;
  b public.branches;
  v_set jsonb;
  v_now timestamptz := clock_timestamp();
  v_end timestamptz;
  v_new uuid;
  v_people uuid[] := public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id));
  p record;
  x uuid;
BEGIN
  SELECT n.id INTO v_new FROM public.appointments o JOIN public.appointments n ON n.tenant_id = o.tenant_id AND n.id = o.rescheduled_to
   WHERE o.tenant_id = g.tenant_id AND o.id = p_appointment AND o.patient_id = ANY (v_people) AND o.state = 'rescheduled' AND n.starts_at = p_start AND n.created_as = 'patient_online';
  IF v_new IS NOT NULL THEN
    RETURN v_new;
  END IF;
  ap := public.patient_page_appointment(g.tenant_id, g.patient_id, p_appointment);
  IF public.patient_page_can(ap, v_now) <> 'self' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: ask_%', public.patient_page_can(ap, v_now) USING ERRCODE = '55000';
  END IF;
  v := public.patient_page_version(ap);
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: service_gone' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches q WHERE q.tenant_id = ap.tenant_id AND q.id = ap.branch_id;
  v_set := public.setting_value_at('SET-16', b.id, v_now);
  IF p_start IS NULL OR p_start = ap.starts_at OR p_start < v_now + make_interval(hours => coalesce((v_set ->> 'batas')::integer, 2)) OR extract(epoch FROM (p_start AT TIME ZONE b.timezone)::time) % 900 <> 0
     OR (p_start AT TIME ZONE b.timezone)::date > (v_now AT TIME ZONE b.timezone)::date + coalesce((v_set ->> 'horizon')::integer, 30) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start' USING ERRCODE = '22023';
  END IF;
  v_end := p_start + make_interval(mins => public.booking_minutes(v));
  PERFORM public.appointment_release(ap);
  IF EXISTS (SELECT 1 FROM public.appointments o WHERE o.tenant_id = ap.tenant_id AND o.patient_id = ANY (v_people) AND o.id <> ap.id AND public.appointment_live(o)
              AND public.appointment_expected(o) < v_end AND p_start < public.appointment_expected(o) + (o.ends_at - o.starts_at)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: patient_overlap' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO p FROM public._public_booking_pick(ap.tenant_id, b.id, v.id, p_start, v_end, ap.performer_staff_id);
  IF NOT FOUND THEN
    SELECT * INTO p FROM public._public_booking_pick(ap.tenant_id, b.id, v.id, p_start, v_end, NULL);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
    END IF;
  END IF;
  v_new := public.uuid_generate_v7();
  INSERT INTO public.appointments (id, tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, source, campaign, note, created_by, created_as)
  VALUES (v_new, ap.tenant_id, ap.branch_id, ap.patient_id, v.id, p.staff_id, p_start, v_end, 'booked', ap.channel, ap.source, ap.campaign, ap.note, NULL, 'patient_online');
  BEGIN
    INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (ap.tenant_id, ap.branch_id, v_new, 'staff', p.staff_id, p_start, v_end);
    FOREACH x IN ARRAY p.rooms LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (ap.tenant_id, ap.branch_id, v_new, 'room', x, p_start, v_end);
    END LOOP;
    FOREACH x IN ARRAY p.devices LOOP
      INSERT INTO public.resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) VALUES (ap.tenant_id, ap.branch_id, v_new, 'device', x, p_start, v_end);
    END LOOP;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: slot_taken' USING ERRCODE = '55000';
  END;
  PERFORM public.catalog_version_reference(v.id);
  -- moved because of the clinic: the patient keeps the price of the booking day (appointment_price_day reads the reason, 0279)
  UPDATE public.appointments SET state = 'rescheduled', rescheduled_to = v_new, state_changed_at = clock_timestamp(),
         state_reason = concat_ws('. ', public.appointment_cause_text(public.appointment_clinic_cause(ap, false, NULL)), 'Dipindah pasien lewat Halaman Pasien') WHERE tenant_id = ap.tenant_id AND id = ap.id;
  PERFORM public.patient_page_event(ap, 'AppointmentRescheduled', jsonb_build_object('new_appointment_id', v_new));
  RETURN v_new;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_move(text, text, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_move(text, text, uuid, timestamptz) TO clinic_app;--> statement-breakpoint

-- A word to the clinic: a wished other time, a cancellation the page may not do itself, a question or a complaint. The desk is told; at most five wait at once.
CREATE FUNCTION public.patient_page_ask(p_token_hash text, p_session_hash text, p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  ap public.appointments;
  v_kind text := p ->> 'kind';
  v_branch uuid := g.branch_id;
  v_on date;
  v_id uuid;
BEGIN
  SELECT r.id INTO v_id FROM public.patient_page_requests r WHERE r.tenant_id = g.tenant_id AND r.command_key = p_key AND r.patient_id = g.patient_id;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - '{kind,appointment_id,wish_on,wish_part,note}'::text[] <> '{}'::jsonb OR v_kind IS NULL OR v_kind NOT IN ('pindah','batal','tanya','keluhan')
     OR length(btrim(coalesce(p ->> 'note', ''))) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: request' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('tanya','keluhan') AND length(btrim(coalesce(p ->> 'note', ''))) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('pindah','batal') THEN
    ap := public.patient_page_appointment(g.tenant_id, g.patient_id, (p ->> 'appointment_id')::uuid);
    v_branch := ap.branch_id;
    IF EXISTS (SELECT 1 FROM public.patient_page_requests r WHERE r.tenant_id = ap.tenant_id AND r.appointment_id = ap.id AND r.done_at IS NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: asked_already' USING ERRCODE = '55000';
    END IF;
    v_on := CASE WHEN v_kind = 'pindah' THEN (p ->> 'wish_on')::date END;
    IF v_on IS NOT NULL AND v_on NOT BETWEEN public.safety_today(ap.tenant_id, ap.branch_id) AND public.safety_today(ap.tenant_id, ap.branch_id) + 180 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: wish_on' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF (SELECT count(*) FROM public.patient_page_requests r WHERE r.tenant_id = g.tenant_id AND r.patient_id = g.patient_id AND (r.done_at IS NULL OR r.created_at > clock_timestamp() - interval '1 hour')) >= 5 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: too_many' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_page_requests (tenant_id, branch_id, patient_id, appointment_id, kind, wish_on, wish_part, note, command_key)
  VALUES (g.tenant_id, v_branch, g.patient_id, ap.id, v_kind, v_on, CASE WHEN v_kind = 'pindah' THEN nullif(p ->> 'wish_part', '') END, nullif(btrim(coalesce(p ->> 'note', '')), ''), p_key) RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT g.tenant_id, 'patient_page_request', r, v_branch, 'patient_page_request', v_id FROM unnest(ARRAY['fo_cashier','central_cs','manager']) r;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_ask(text, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_ask(text, text, text, jsonb) TO clinic_app;--> statement-breakpoint
-- Health questions before the visit, in the kinds of the intake (0052). A new set stands beside the older one; the newest counts.
CREATE FUNCTION public.patient_page_answers(p_token_hash text, p_session_hash text, p_key text, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  v_branch uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.patient_previsit_answers a WHERE a.tenant_id = g.tenant_id AND a.command_key = p_key AND a.patient_id = g.patient_id) THEN
    RETURN;
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p = '{}'::jsonb OR p - '{allergy,medication,pregnancy,condition,skincare,prior_treatment,note}'::text[] <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string' OR length(btrim(e.value #>> '{}')) NOT BETWEEN 1 AND 500) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
  END IF;
  SELECT ap.branch_id INTO v_branch FROM public.appointments ap WHERE ap.tenant_id = g.tenant_id AND ap.patient_id = ANY (public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id)))
     AND public.appointment_live(ap) AND ap.ends_at > clock_timestamp() ORDER BY ap.starts_at LIMIT 1;
  IF v_branch IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_appointment' USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM public.patient_previsit_answers a WHERE a.tenant_id = g.tenant_id AND a.patient_id = g.patient_id AND a.created_at > clock_timestamp() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: too_many' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.patient_previsit_answers (tenant_id, branch_id, patient_id, answers, command_key) VALUES (g.tenant_id, v_branch, g.patient_id, p, p_key);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_answers(text, text, text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_answers(text, text, text, jsonb) TO clinic_app;--> statement-breakpoint

-- The clinic's side. A link and a one-time code are made together, shown once and handed over; the older link of the patient ends. In the audit by name.
CREATE FUNCTION public.patient_page_staff(p_tenant uuid, p_role text, p_patient uuid, p_write boolean) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_role NOT IN ('fo_cashier','central_cs','bc','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not handle the patient page' USING ERRCODE = '42501';
  ELSIF p_write AND NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the clinic cannot change this now' USING ERRCODE = '42501';
  ELSIF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  ELSIF public.patient_is_merged(p_tenant, p_patient) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: merged' USING ERRCODE = '55000';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_staff(uuid, text, uuid, boolean) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.patient_page_close(p_tenant uuid, p_patient uuid, p_reason text, p_staff uuid) RETURNS integer
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  n integer;
BEGIN
  UPDATE public.patient_pages SET ended_at = clock_timestamp(), ended_by = p_staff, ended_reason = p_reason, session_hash = NULL, session_expires_at = NULL, code_hash = NULL, code_by = NULL, code_expires_at = NULL
   WHERE tenant_id = p_tenant AND patient_id = p_patient AND ended_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_close(uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.patient_page_make(p_key text, p_patient uuid, p_token_hash text, p_code_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  g public.patient_pages;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  PERFORM public.patient_page_staff(a.tenant_id, a.role, p_patient, true);
  PERFORM public.patient_page_close(a.tenant_id, p_patient, 'new_link', a.staff_id);
  INSERT INTO public.patient_pages (tenant_id, branch_id, patient_id, origin, phone, token_hash, expires_at, code_hash, code_by, code_expires_at, made_by, made_as, command_key)
  VALUES (a.tenant_id, coalesce(a.branch_id, (SELECT p.registered_branch_id FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient)), p_patient, 'staff', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = a.tenant_id AND cp.patient_id = p_patient AND cp.kind = 'phone' AND cp.is_primary),
          p_token_hash, clock_timestamp() + interval '90 days', p_code_hash, 'staff', clock_timestamp() + interval '24 hours', a.staff_id, a.role, p_key) RETURNING * INTO g;
  PERFORM public.audit_append('settings_change', 'patient_page', g.id, 'success', 'patient_page_made');
  RETURN jsonb_build_object('expires_at', g.expires_at, 'code_until', g.code_expires_at);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_make(text, uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_make(text, uuid, text, text) TO clinic_app;--> statement-breakpoint
-- Ends every link of the patient, also those of an aftercare message.
CREATE FUNCTION public.patient_page_end(p_patient uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  n integer;
  m integer;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  PERFORM public.patient_page_staff(a.tenant_id, a.role, p_patient, true);
  n := public.patient_page_close(a.tenant_id, p_patient, 'staff', a.staff_id);
  UPDATE public.aftercare_notices SET expires_at = clock_timestamp(), session_hash = NULL, session_expires_at = NULL, otp_hash = NULL, otp_expires_at = NULL
   WHERE tenant_id = a.tenant_id AND patient_id = p_patient AND expires_at > clock_timestamp();
  GET DIAGNOSTICS m = ROW_COUNT;
  IF n + m > 0 THEN
    PERFORM public.audit_append('settings_change', 'patient', p_patient, 'success', 'patient_page_ended');
  END IF;
  RETURN n + m;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_end(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_end(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.patient_page_status(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  PERFORM public.patient_page_staff(a.tenant_id, a.role, p_patient, false);
  RETURN jsonb_build_object(
    'link', (SELECT jsonb_build_object('at', g.created_at, 'by', s.display_name, 'origin', g.origin, 'expires_at', g.expires_at, 'opened_at', g.opened_at, 'code_until', CASE WHEN g.code_by = 'staff' AND g.code_expires_at > clock_timestamp() THEN g.code_expires_at END)
               FROM public.patient_pages g LEFT JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.made_by
              WHERE g.tenant_id = a.tenant_id AND g.patient_id = p_patient AND g.ended_at IS NULL AND g.expires_at > clock_timestamp()),
    'aftercare', (SELECT count(*) FROM public.aftercare_notices n WHERE n.tenant_id = a.tenant_id AND n.patient_id = p_patient AND n.expires_at > clock_timestamp()),
    'ended', (SELECT jsonb_build_object('at', g.ended_at, 'reason', g.ended_reason) FROM public.patient_pages g WHERE g.tenant_id = a.tenant_id AND g.patient_id = p_patient ORDER BY g.created_at DESC, g.id DESC LIMIT 1),
    'phone', EXISTS (SELECT 1 FROM public.contact_points cp WHERE cp.tenant_id = a.tenant_id AND cp.patient_id = p_patient AND cp.kind = 'phone' AND cp.is_primary));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_status(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_status(uuid) TO clinic_app;--> statement-breakpoint

-- What patients asked from their page: the desk and the manager of the branch, Central CS for all. The words are the patient's own, as in Pesan.
CREATE FUNCTION public.patient_page_request_list(p_done boolean, p_appointment uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read what patients asked' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.o) FROM (
    SELECT row_number() OVER (ORDER BY CASE WHEN p_done THEN r.done_at END DESC, r.created_at) AS o, jsonb_build_object('id', r.id, 'kind', r.kind, 'at', r.created_at, 'branch', b.name, 'timezone', b.timezone, 'patient_id', pt.id, 'patient_name', pt.full_name,
             'patient_mrn', pt.mrn, 'wish_on', r.wish_on, 'wish_part', r.wish_part, 'note', r.note, 'appointment_id', r.appointment_id, 'starts_at', ap.starts_at, 'service', cv.name, 'appointment_open', ap.state IN ('booked','confirmed'),
             'done_at', r.done_at, 'done_by', s.display_name, 'answer', r.answer) AS j
      FROM public.patient_page_requests r JOIN public.branches b ON b.tenant_id = r.tenant_id AND b.id = r.branch_id
      JOIN public.patients pt ON pt.tenant_id = r.tenant_id AND pt.id = public.patient_canonical(r.tenant_id, r.patient_id)
      LEFT JOIN public.appointments ap ON ap.tenant_id = r.tenant_id AND ap.id = r.appointment_id
      LEFT JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
      LEFT JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.done_by
     WHERE r.tenant_id = a.tenant_id AND (r.done_at IS NOT NULL) = coalesce(p_done, false) AND (a.role = 'central_cs' OR r.branch_id = a.branch_id) AND (p_appointment IS NULL OR r.appointment_id = p_appointment)
     ORDER BY CASE WHEN p_done THEN r.done_at END DESC, r.created_at LIMIT 200) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_request_list(boolean, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_request_list(boolean, uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.patient_page_request_done(p_request uuid, p_answer text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.patient_page_requests;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('fo_cashier','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not answer what patients asked' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.patient_page_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request AND (a.role = 'central_cs' OR x.branch_id = a.branch_id) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
  ELSIF r.done_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: done_already' USING ERRCODE = '55000';
  END IF;
  IF p_answer IS NOT NULL AND btrim(p_answer) <> '' AND length(btrim(p_answer)) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answer' USING ERRCODE = '22023';
  END IF;
  UPDATE public.patient_page_requests SET done_at = clock_timestamp(), done_by = a.staff_id, done_as = a.role, answer = nullif(btrim(coalesce(p_answer, '')), '') WHERE tenant_id = r.tenant_id AND id = r.id;
  PERFORM public.notification_settle(r.tenant_id, r.id, '{patient_page_request}', true);
  PERFORM public.audit_append('settings_change', 'patient_page_request', r.id, 'success', 'patient_request_done');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_request_done(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_request_done(uuid, text) TO clinic_app;--> statement-breakpoint

-- What the patient wrote before the visit, for BC, doctor, nurse and responsible doctor of the branch of the visit; "not checked" until the intake is sent.
CREATE FUNCTION public.patient_previsit_read(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  r jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('bc','doctor','nurse','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read health answers' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit AND x.branch_id = a.branch_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  -- the newest set written after the visit before this one: older answers were for that visit
  SELECT jsonb_build_object('answers', q.answers, 'at', q.created_at, 'checked', q.checked_at IS NOT NULL) INTO r FROM public.patient_previsit_answers q
   WHERE q.tenant_id = a.tenant_id AND q.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, v.patient_id)))
     AND (q.visit_id IS NULL OR q.visit_id = v.id) AND q.created_at < coalesce(v.closed_at, 'infinity') AND q.created_at > v.checked_in_at - interval '90 days' ORDER BY q.created_at DESC, q.id DESC LIMIT 1;
  IF r IS NOT NULL THEN
    PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'previsit_answers_viewed');
  END IF;
  RETURN r;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_previsit_read(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_previsit_read(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.patient_previsit_checked() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE public.patient_previsit_answers SET checked_at = clock_timestamp(), checked_by = NEW.author_id, checked_as = NEW.author_role, visit_id = NEW.visit_id
   WHERE tenant_id = NEW.tenant_id AND patient_id = ANY (public.patient_cluster(NEW.tenant_id, public.patient_canonical(NEW.tenant_id, NEW.patient_id))) AND checked_at IS NULL;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_previsit_checked() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER intakes_previsit_checked AFTER UPDATE OF state ON public.intakes FOR EACH ROW WHEN (NEW.state = 'sent' AND OLD.state <> 'sent') EXECUTE FUNCTION public.patient_previsit_checked();--> statement-breakpoint

-- The link that a finished online booking gives: the phone was proved by the booking's own code minutes ago. The ticket works once, for an hour.
CREATE FUNCTION public.patient_page_from_booking(p_slug text, p_intent_hash text, p_command_key text, p_token_hash text, p_ticket_hash text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_t record;
  ap public.appointments;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: public booking runs unbound' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_t FROM public._public_booking_tenant(p_slug);
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_t.tenant_id::text, 0));
  SELECT x.* INTO ap FROM public.public_booking_intents i JOIN public.appointments x ON x.tenant_id = i.tenant_id AND x.id = i.appointment_id
   WHERE i.tenant_id = v_t.tenant_id AND i.intent_hash = p_intent_hash AND i.command_key = p_command_key AND i.consumed_at > clock_timestamp() - interval '10 minutes';
  IF NOT FOUND OR EXISTS (SELECT 1 FROM public.patient_pages g WHERE g.tenant_id = v_t.tenant_id AND g.command_key = 'booking:' || ap.id::text)
     OR (SELECT count(*) FROM public.contact_points cp WHERE cp.tenant_id = ap.tenant_id AND cp.patient_id = ap.patient_id AND cp.kind = 'phone') <> 1 THEN
    RETURN false; -- made once per booking, and only when the phone that got the code is the patient's one phone
  END IF;
  PERFORM public.patient_page_close(ap.tenant_id, ap.patient_id, 'new_link', NULL);
  INSERT INTO public.patient_pages (tenant_id, branch_id, patient_id, origin, phone, token_hash, expires_at, code_hash, code_by, code_expires_at, made_as, command_key)
  VALUES (ap.tenant_id, ap.branch_id, ap.patient_id, 'booking', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = ap.tenant_id AND cp.patient_id = ap.patient_id AND cp.kind = 'phone' AND cp.is_primary),
          p_token_hash, clock_timestamp() + interval '90 days', p_ticket_hash, 'booking', clock_timestamp() + interval '1 hour', 'patient_online', 'booking:' || ap.id::text);
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_page_from_booking(text, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_page_from_booking(text, text, text, text, text) TO clinic_app;
