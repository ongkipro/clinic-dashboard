-- 0518_online_checks: wgrowt (VF-4, d-patient 8, PR-70, PR-43). Expand only. Health answers and photos from outside, a signed record without a visit: REVIEW_REQUIRED.
-- Cek Kondisi Online: from her Halaman Pasien (0507) a known patient sends short answers and one to four face photos between visits. A sign of danger never
-- waits in the doctor's queue: the page tells her to phone, and the branch gets a call to make within 15 minutes. The others wait for a doctor of the branch
-- of her last examination, who answers and signs (lanjut, ubah, datang, keluhan) within the hours of SET-51; past them the manager and the responsible
-- doctor are told. The answer is a record of its own (online_check_answers), never a made-up visit; a later word is a new version beside it.
-- Off until the owner switches SET-51 on. No fee: a fee needs a bill without a visit, which does not exist; "datang" is billed at the visit.
-- Constraint made wider: patient_page_requests, one more kind (the doctor asks her to come).
-- Rollback: the older image never calls these functions; SET-51 and the kind "datang" are unknown to it (a request of that kind shows without a name).

CREATE TABLE "online_check_answers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"outcome" text NOT NULL,
	"reply" text NOT NULL,
	"routine" text,
	"note" text,
	"meeting_url" text,
	"meeting_at" timestamp with time zone,
	"complaint_id" uuid,
	"content_hash" text NOT NULL,
	"signed_by" uuid NOT NULL,
	"signed_as" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "online_check_answers_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "online_check_answers_version_key" UNIQUE("tenant_id","check_id","version"),
	CONSTRAINT "online_check_answers_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "online_check_answers_check" CHECK ("online_check_answers"."version" > 0 and "online_check_answers"."outcome" in ('lanjut','ubah','datang','keluhan') and length(btrim("online_check_answers"."reply")) between 10 and 1500
      and ("online_check_answers"."routine" is null or length(btrim("online_check_answers"."routine")) between 3 and 1500) and ("online_check_answers"."outcome" <> 'ubah' or "online_check_answers"."routine" is not null) and ("online_check_answers"."note" is null or length(btrim("online_check_answers"."note")) between 3 and 1500)
      and ("online_check_answers"."meeting_url" is null or length("online_check_answers"."meeting_url") <= 500 and "online_check_answers"."meeting_url" ~ '^https://[^[:space:]]+$') and ("online_check_answers"."meeting_at" is null or "online_check_answers"."meeting_url" is not null)
      and "online_check_answers"."signed_as" = 'doctor' and "online_check_answers"."content_hash" ~ '^[0-9a-f]{64}$' and "online_check_answers"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "online_check_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"reached" boolean NOT NULL,
	"note" text,
	"by_staff_id" uuid NOT NULL,
	"by_role" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "online_check_calls_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "online_check_calls_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "online_check_calls_check" CHECK (("online_check_calls"."note" is null or length(btrim("online_check_calls"."note")) between 3 and 500) and (not "online_check_calls"."reached" or "online_check_calls"."note" is not null) and "online_check_calls"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "online_check_photos" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sealed" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "online_check_photos_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "online_check_photos_position_key" UNIQUE("tenant_id","check_id","position"),
	CONSTRAINT "online_check_photos_check" CHECK ("online_check_photos"."position" between 1 and 4 and "online_check_photos"."content_type" in ('image/jpeg','image/png','image/webp') and "online_check_photos"."size_bytes" between 1 and 3145728 and octet_length("online_check_photos"."sealed") > 0)
);
--> statement-breakpoint
CREATE TABLE "online_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"red" text[] NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"escalated_at" timestamp with time zone,
	"called_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	CONSTRAINT "online_checks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "online_checks_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "online_checks_check" CHECK (jsonb_typeof("online_checks"."answers") = 'object' and pg_column_size("online_checks"."answers") <= 8192 and "online_checks"."red" <@ '{sesak,bengkak,nyeri,lihat,pucat,demam}'::text[]
      and ("online_checks"."called_at" is null or cardinality("online_checks"."red") > 0) and "online_checks"."due_at" > "online_checks"."created_at" and "online_checks"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
ALTER TABLE "online_check_answers" ADD CONSTRAINT "online_check_answers_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_answers" ADD CONSTRAINT "online_check_answers_check_fk" FOREIGN KEY ("tenant_id","check_id") REFERENCES "public"."online_checks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_answers" ADD CONSTRAINT "online_check_answers_signed_by_fk" FOREIGN KEY ("tenant_id","signed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_answers" ADD CONSTRAINT "online_check_answers_complaint_fk" FOREIGN KEY ("tenant_id","complaint_id") REFERENCES "public"."complaint_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_calls" ADD CONSTRAINT "online_check_calls_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_calls" ADD CONSTRAINT "online_check_calls_check_fk" FOREIGN KEY ("tenant_id","check_id") REFERENCES "public"."online_checks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_calls" ADD CONSTRAINT "online_check_calls_by_fk" FOREIGN KEY ("tenant_id","by_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_photos" ADD CONSTRAINT "online_check_photos_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_check_photos" ADD CONSTRAINT "online_check_photos_check_fk" FOREIGN KEY ("tenant_id","check_id") REFERENCES "public"."online_checks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_checks" ADD CONSTRAINT "online_checks_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_checks" ADD CONSTRAINT "online_checks_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_checks" ADD CONSTRAINT "online_checks_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "online_check_calls_check_idx" ON "online_check_calls" USING btree ("tenant_id","check_id","created_at");--> statement-breakpoint
CREATE INDEX "online_checks_open_idx" ON "online_checks" USING btree ("tenant_id","branch_id","created_at") WHERE "online_checks"."answered_at" is null;--> statement-breakpoint
CREATE INDEX "online_checks_patient_idx" ON "online_checks" USING btree ("tenant_id","patient_id","created_at");--> statement-breakpoint
INSERT INTO public.setting_defs (key, group_slug, label, kind, scope, spec, default_value, changers, drafts) VALUES
  ('SET-51', 'klinis', 'Cek Kondisi Online', 'value', 'tenant', '{"t":"obj","f":[{"k":"aktif","l":"Dibuka di Halaman Pasien","s":{"t":"bool"}},{"k":"jam","l":"Dijawab dokter paling lama","s":{"t":"int","min":1,"max":72,"unit":"jam"}}]}'::jsonb, '{"aktif":false,"jam":24}'::jsonb, ARRAY['owner']::text[], '[]'::jsonb);--> statement-breakpoint
ALTER TABLE public.online_checks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.online_check_photos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.online_check_calls ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.online_check_answers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.online_checks, public.online_check_photos, public.online_check_calls, public.online_check_answers FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.online_checks', 'tenant-shared', 'clinical', '{}', 'online_check_send, online_check_call, online_check_answer, online_check_scan_tenant (src/modules/clinical/online)', 'the branch of the last examination'),
  ('public.online_check_photos', 'tenant-shared', 'clinical', '{}', 'online_check_send (src/modules/clinical/online)', 'as its check'),
  ('public.online_check_calls', 'tenant-shared', 'clinical', '{}', 'online_check_call (src/modules/clinical/online)', 'as its check'),
  ('public.online_check_answers', 'tenant-shared', 'clinical', '{}', 'online_check_answer (src/modules/clinical/online)', 'as its check');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.online_checks', 'never'), ('public.online_check_photos', 'never'), ('public.online_check_calls', 'never'), ('public.online_check_answers', 'never');--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('online_check_new', 'Cek Kondisi Online menunggu jawaban dokter', '{doctor}', '{online_check}', false),
  ('online_check_red', 'Telepon pasien sekarang: tanda bahaya dari Cek Kondisi Online', '{fo_cashier,nurse,doctor,facility_head,manager}', '{online_check}', false),
  ('online_check_late', 'Cek Kondisi Online lewat batas waktu', '{doctor,facility_head,manager}', '{online_check}', false),
  ('online_check_answered', 'Dokter sudah menjawab Cek Kondisi Online, beri tahu pasien', '{fo_cashier}', '{online_check}', false);--> statement-breakpoint
ALTER TABLE public.patient_page_requests DROP CONSTRAINT patient_page_requests_check;--> statement-breakpoint
ALTER TABLE public.patient_page_requests ADD CONSTRAINT "patient_page_requests_check" CHECK ("patient_page_requests"."kind" in ('pindah','batal','tanya','keluhan','datang') and ("patient_page_requests"."kind" in ('pindah','batal')) = ("patient_page_requests"."appointment_id" is not null)
      and ("patient_page_requests"."wish_part" is null or "patient_page_requests"."wish_part" in ('pagi','siang','sore')) and ("patient_page_requests"."kind" = 'pindah' or num_nonnulls("patient_page_requests"."wish_on", "patient_page_requests"."wish_part") = 0)
      and ("patient_page_requests"."note" is null or length(btrim("patient_page_requests"."note")) between 3 and 500) and ("patient_page_requests"."kind" in ('pindah','batal','datang') or "patient_page_requests"."note" is not null)
      and num_nonnulls("patient_page_requests"."done_at", "patient_page_requests"."done_by", "patient_page_requests"."done_as") in (0, 3) and ("patient_page_requests"."answer" is null or "patient_page_requests"."done_at" is not null and length(btrim("patient_page_requests"."answer")) between 3 and 500)
      and "patient_page_requests"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint

-- Guards: what the patient sent, a call and a signed answer never change and are never deleted. Of a check only its course moves on: told late (once),
-- reached (once, with a new time for the doctor), answered (once).
CREATE FUNCTION public.online_check_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'an online check is never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME <> 'online_checks' THEN
      RAISE EXCEPTION 'a signed or sent part of an online check never changes' USING ERRCODE = '42501';
    ELSIF to_jsonb(NEW) - '{due_at,escalated_at,called_at,answered_at}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{due_at,escalated_at,called_at,answered_at}'::text[]
       OR OLD.escalated_at IS NOT NULL AND NEW.escalated_at IS DISTINCT FROM OLD.escalated_at
       OR OLD.called_at IS NOT NULL AND NEW.called_at IS DISTINCT FROM OLD.called_at
       OR OLD.answered_at IS NOT NULL AND NEW.answered_at IS DISTINCT FROM OLD.answered_at
       OR NEW.due_at IS DISTINCT FROM OLD.due_at AND NOT (OLD.called_at IS NULL AND NEW.called_at IS NOT NULL) THEN
      RAISE EXCEPTION 'an online check only moves on' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER online_checks_guard BEFORE INSERT OR UPDATE OR DELETE ON public.online_checks FOR EACH ROW EXECUTE FUNCTION public.online_check_guard();--> statement-breakpoint
ALTER TABLE public.online_checks ENABLE ALWAYS TRIGGER online_checks_guard;--> statement-breakpoint
CREATE TRIGGER online_checks_no_truncate BEFORE TRUNCATE ON public.online_checks FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.online_checks ENABLE ALWAYS TRIGGER online_checks_no_truncate;--> statement-breakpoint
CREATE TRIGGER online_check_photos_guard BEFORE INSERT OR UPDATE OR DELETE ON public.online_check_photos FOR EACH ROW EXECUTE FUNCTION public.online_check_guard();--> statement-breakpoint
ALTER TABLE public.online_check_photos ENABLE ALWAYS TRIGGER online_check_photos_guard;--> statement-breakpoint
CREATE TRIGGER online_check_photos_no_truncate BEFORE TRUNCATE ON public.online_check_photos FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.online_check_photos ENABLE ALWAYS TRIGGER online_check_photos_no_truncate;--> statement-breakpoint
CREATE TRIGGER online_check_calls_guard BEFORE INSERT OR UPDATE OR DELETE ON public.online_check_calls FOR EACH ROW EXECUTE FUNCTION public.online_check_guard();--> statement-breakpoint
ALTER TABLE public.online_check_calls ENABLE ALWAYS TRIGGER online_check_calls_guard;--> statement-breakpoint
CREATE TRIGGER online_check_calls_no_truncate BEFORE TRUNCATE ON public.online_check_calls FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.online_check_calls ENABLE ALWAYS TRIGGER online_check_calls_no_truncate;--> statement-breakpoint
CREATE TRIGGER online_check_answers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.online_check_answers FOR EACH ROW EXECUTE FUNCTION public.online_check_guard();--> statement-breakpoint
ALTER TABLE public.online_check_answers ENABLE ALWAYS TRIGGER online_check_answers_guard;--> statement-breakpoint
CREATE TRIGGER online_check_answers_no_truncate BEFORE TRUNCATE ON public.online_check_answers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.online_check_answers ENABLE ALWAYS TRIGGER online_check_answers_no_truncate;--> statement-breakpoint

-- Whether this patient may send one now: NULL, else why not. `p_red`: a sign of danger is taken past the limits, unless one is waiting for its call.
CREATE FUNCTION public.online_check_block(p_tenant uuid, p_patient uuid, p_red boolean, p_now timestamptz, OUT why text, OUT branch_id uuid) RETURNS record
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_people uuid[] := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient));
BEGIN
  SELECT v.branch_id INTO branch_id FROM public.examinations e JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
   WHERE e.tenant_id = p_tenant AND v.patient_id = ANY (v_people) AND e.state = 'signed' ORDER BY v.checked_in_at DESC, v.id DESC LIMIT 1;
  why := CASE
    WHEN NOT coalesce((public.followup_setting(p_tenant, 'SET-51', p_now) ->> 'aktif')::boolean, false) THEN 'off'
    WHEN branch_id IS NULL THEN 'unknown'
    WHEN (SELECT p.birth_date FROM public.patients p WHERE p.tenant_id = p_tenant AND p.id = p_patient) > public.safety_today(p_tenant, branch_id) - interval '18 years' THEN 'age'
    WHEN EXISTS (SELECT 1 FROM public.online_checks c WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (v_people) AND c.answered_at IS NULL
                    AND (NOT p_red OR cardinality(c.red) > 0 AND c.called_at IS NULL)) THEN 'waiting'
    WHEN NOT p_red AND (SELECT count(*) FROM public.online_checks c WHERE c.tenant_id = p_tenant AND c.patient_id = ANY (v_people) AND c.created_at > p_now - interval '7 days') >= 3 THEN 'week' END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_block(uuid, uuid, boolean, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- What her page shows: whether she can send one, and what she sent with the doctor's signed words. A note for the clinic is not in it.
CREATE FUNCTION public.online_check_state(p_token_hash text, p_session_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_session(p_token_hash, p_session_hash);
BEGIN
  RETURN jsonb_build_object(
    'why', CASE WHEN NOT public.tenant_capability('existing_appointment') THEN 'off' ELSE (public.online_check_block(g.tenant_id, g.patient_id, false, clock_timestamp())).why END,
    'hours', (public.followup_setting(g.tenant_id, 'SET-51', clock_timestamp()) ->> 'jam')::integer,
    'sent', coalesce((SELECT jsonb_agg(x.j ORDER BY x.at DESC) FROM (
      SELECT c.created_at AS at, jsonb_build_object('id', c.id, 'at', c.created_at, 'timezone', b.timezone, 'complaint', c.answers ->> 'keluhan', 'red', cardinality(c.red) > 0, 'called', c.called_at IS NOT NULL,
               'photos', (SELECT count(*) FROM public.online_check_photos f WHERE f.tenant_id = c.tenant_id AND f.check_id = c.id),
               'answers', coalesce((SELECT jsonb_agg(jsonb_build_object('outcome', w.outcome, 'reply', w.reply, 'routine', w.routine, 'meeting_url', w.meeting_url, 'meeting_at', w.meeting_at, 'at', w.signed_at, 'by', s.display_name) ORDER BY w.version)
                  FROM public.online_check_answers w JOIN public.staff s ON s.tenant_id = w.tenant_id AND s.id = w.signed_by WHERE w.tenant_id = c.tenant_id AND w.check_id = c.id), '[]'::jsonb)) AS j
        FROM public.online_checks c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
       WHERE c.tenant_id = g.tenant_id AND c.patient_id = ANY (public.patient_cluster(g.tenant_id, public.patient_canonical(g.tenant_id, g.patient_id)))
       ORDER BY c.created_at DESC LIMIT 5) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_state(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_state(text, text) TO clinic_app;--> statement-breakpoint

-- One check of the patient. Photos arrive sealed by the app under the key of the command. True: a sign of danger, call now.
CREATE FUNCTION public.online_check_send(p_token_hash text, p_session_hash text, p_key text, p jsonb, p_red text[], p_types text[], p_sizes integer[], p_sealed bytea[]) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  g record := public.patient_page_writer(p_token_hash, p_session_hash);
  c public.online_checks;
  k record;
  v_now timestamptz := clock_timestamp();
  v_red text[] := ARRAY(SELECT DISTINCT r FROM unnest(coalesce(p_red, '{}')) r ORDER BY r);
  v_is_red boolean := cardinality(coalesce(p_red, '{}')) > 0;
  v_n integer := coalesce(cardinality(p_sealed), 0);
BEGIN
  SELECT * INTO c FROM public.online_checks x WHERE x.tenant_id = g.tenant_id AND x.command_key = p_key AND x.patient_id = g.patient_id;
  IF c.id IS NOT NULL THEN
    RETURN cardinality(c.red) > 0;
  END IF;
  SELECT * INTO k FROM public.online_check_block(g.tenant_id, g.patient_id, v_is_red, v_now);
  IF k.why IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: check_%', k.why USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - '{keluhan,sejak,rasa,produk,setuju}'::text[] <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string')
     OR length(btrim(coalesce(p ->> 'keluhan', ''))) NOT BETWEEN 3 AND 1000 OR length(btrim(coalesce(p ->> 'sejak', ''))) NOT BETWEEN 1 AND 100
     OR coalesce(p ->> 'rasa', '') NOT IN ('membaik','sama','memburuk') OR p ? 'produk' AND length(btrim(p ->> 'produk')) NOT BETWEEN 1 AND 500
     OR array_position(v_red, NULL) IS NOT NULL OR NOT v_red <@ '{sesak,bengkak,nyeri,lihat,pucat,demam}'::text[] THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: check' USING ERRCODE = '22023';
  ELSIF p ->> 'setuju' IS DISTINCT FROM 'ya' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: check_consent' USING ERRCODE = '22023';
  ELSIF v_n > 4 OR v_n = 0 AND NOT v_is_red OR coalesce(cardinality(p_types), 0) <> v_n OR coalesce(cardinality(p_sizes), 0) <> v_n THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: check_photos' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.online_checks (tenant_id, branch_id, patient_id, answers, red, command_key, created_at, due_at)
  VALUES (g.tenant_id, k.branch_id, g.patient_id, p, v_red, p_key, v_now,
          v_now + CASE WHEN v_is_red THEN interval '15 minutes' ELSE make_interval(hours => (public.followup_setting(g.tenant_id, 'SET-51', v_now) ->> 'jam')::integer) END) RETURNING * INTO c;
  INSERT INTO public.online_check_photos (tenant_id, check_id, position, content_type, size_bytes, sealed)
  SELECT c.tenant_id, c.id, i, p_types[i], p_sizes[i], p_sealed[i] FROM generate_series(1, v_n) i;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
  SELECT c.tenant_id, CASE WHEN v_is_red THEN 'online_check_red' ELSE 'online_check_new' END, r, c.branch_id, 'online_check', c.id
    FROM unnest(CASE WHEN v_is_red THEN ARRAY['fo_cashier','nurse','doctor','facility_head','manager'] ELSE ARRAY['doctor'] END) r;
  RETURN v_is_red;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_send(text, text, text, jsonb, text[], text[], integer[], bytea[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_send(text, text, text, jsonb, text[], text[], integer[], bytea[]) TO clinic_app;--> statement-breakpoint

-- The list of the branch. Doctor, nurse and responsible doctor see what it is about; the desk and the manager only whom to phone and whether it is answered.
CREATE FUNCTION public.online_check_list(p_done boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_reads boolean;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('doctor','nurse','facility_head','fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not see online checks' USING ERRCODE = '42501';
  END IF;
  v_reads := a.role IN ('doctor','nurse','facility_head');
  RETURN jsonb_build_object('on', coalesce((public.followup_setting(a.tenant_id, 'SET-51', clock_timestamp()) ->> 'aktif')::boolean, false),
    'rows', coalesce((SELECT jsonb_agg(x.j ORDER BY x.o) FROM (
      SELECT row_number() OVER (ORDER BY CASE WHEN p_done THEN c.answered_at END DESC, (cardinality(c.red) > 0 AND c.called_at IS NULL) DESC, c.due_at) AS o,
             jsonb_strip_nulls(jsonb_build_object('id', c.id, 'at', c.created_at, 'due_at', c.due_at, 'timezone', b.timezone, 'late', NOT coalesce(p_done, false) AND c.due_at <= clock_timestamp(),
               'red', cardinality(c.red) > 0, 'call', cardinality(c.red) > 0 AND c.called_at IS NULL, 'called_at', c.called_at,
               'tries', (SELECT count(*) FROM public.online_check_calls t WHERE t.tenant_id = c.tenant_id AND t.check_id = c.id AND NOT t.reached),
               'last_try', (SELECT max(t.created_at) FROM public.online_check_calls t WHERE t.tenant_id = c.tenant_id AND t.check_id = c.id),
               'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn,
               'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = pt.tenant_id AND cp.patient_id = pt.id AND cp.kind = 'phone' AND cp.is_primary),
               'answered_at', c.answered_at, 'answered_by', s.display_name,
               'complaint', CASE WHEN v_reads THEN c.answers ->> 'keluhan' END, 'outcome', CASE WHEN v_reads THEN w.outcome END)) AS j
        FROM public.online_checks c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
        JOIN public.patients pt ON pt.tenant_id = c.tenant_id AND pt.id = public.patient_canonical(c.tenant_id, c.patient_id)
        LEFT JOIN LATERAL (SELECT q.outcome, q.signed_by FROM public.online_check_answers q WHERE q.tenant_id = c.tenant_id AND q.check_id = c.id ORDER BY q.version DESC LIMIT 1) w ON true
        LEFT JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = w.signed_by
       WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
         AND CASE WHEN coalesce(p_done, false) THEN c.answered_at IS NOT NULL AND (cardinality(c.red) = 0 OR c.called_at IS NOT NULL) ELSE c.answered_at IS NULL OR cardinality(c.red) > 0 AND c.called_at IS NULL END
       ORDER BY o LIMIT 200) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_list(boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_list(boolean) TO clinic_app;--> statement-breakpoint

-- One check of the active branch for whoever reads records there.
CREATE FUNCTION public.online_check_of(p_tenant uuid, p_branch uuid, p_role text, p_check uuid) RETURNS public.online_checks
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.online_checks;
BEGIN
  IF p_role NOT IN ('doctor','nurse','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read online checks' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.online_checks x WHERE x.tenant_id = p_tenant AND x.id = p_check AND x.branch_id = p_branch;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: online check not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN c;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_of(uuid, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.online_check_open(p_check uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.online_checks;
  v_out jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  c := public.online_check_of(a.tenant_id, a.branch_id, a.role, p_check);
  SELECT jsonb_build_object('id', c.id, 'at', c.created_at, 'due_at', c.due_at, 'timezone', b.timezone, 'late', c.due_at <= clock_timestamp() AND (c.answered_at IS NULL OR cardinality(c.red) > 0 AND c.called_at IS NULL),
           'answers', c.answers - 'setuju', 'red', to_jsonb(c.red), 'called_at', c.called_at, 'answered_at', c.answered_at,
           'patient_id', pt.id, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'birth_date', pt.birth_date,
           'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = pt.tenant_id AND cp.patient_id = pt.id AND cp.kind = 'phone' AND cp.is_primary),
           'photos', CASE WHEN public.media_readable(c.tenant_id, c.branch_id, 'photo') THEN coalesce((SELECT jsonb_agg(f.id ORDER BY f.position) FROM public.online_check_photos f WHERE f.tenant_id = c.tenant_id AND f.check_id = c.id), '[]'::jsonb) ELSE '[]'::jsonb END,
           'calls', coalesce((SELECT jsonb_agg(jsonb_build_object('at', t.created_at, 'reached', t.reached, 'note', t.note, 'by', s.display_name, 'role', t.by_role) ORDER BY t.created_at)
                      FROM public.online_check_calls t JOIN public.staff s ON s.tenant_id = t.tenant_id AND s.id = t.by_staff_id WHERE t.tenant_id = c.tenant_id AND t.check_id = c.id), '[]'::jsonb),
           'replies', coalesce((SELECT jsonb_agg(jsonb_build_object('version', w.version, 'outcome', w.outcome, 'reply', w.reply, 'routine', w.routine, 'note', w.note, 'meeting_url', w.meeting_url, 'meeting_at', w.meeting_at,
                        'complaint_id', w.complaint_id, 'at', w.signed_at, 'by', s.display_name, 'hash', w.content_hash) ORDER BY w.version)
                      FROM public.online_check_answers w JOIN public.staff s ON s.tenant_id = w.tenant_id AND s.id = w.signed_by WHERE w.tenant_id = c.tenant_id AND w.check_id = c.id), '[]'::jsonb))
    INTO v_out FROM public.patients pt JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id WHERE pt.tenant_id = c.tenant_id AND pt.id = public.patient_canonical(c.tenant_id, c.patient_id);
  PERFORM public.audit_append('clinical_read', 'online_check', c.id, 'success');
  RETURN v_out;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_open(uuid) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.online_check_photo_open(p_photo uuid) RETURNS TABLE (content_type text, sealed bytea, seal_key text, "position" smallint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  f public.online_check_photos;
  c public.online_checks;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  SELECT * INTO f FROM public.online_check_photos x WHERE x.tenant_id = a.tenant_id AND x.id = p_photo;
  c := public.online_check_of(a.tenant_id, a.branch_id, a.role, f.check_id);
  IF NOT public.media_readable(c.tenant_id, c.branch_id, 'photo') OR NOT public.media_area_open(c.tenant_id, c.branch_id, c.patient_id, 'face', NULL) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: photo not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'online_check_photo', f.id, 'success');
  RETURN QUERY SELECT f.content_type, f.sealed, c.command_key, f.position;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_photo_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_photo_open(uuid) TO clinic_app;--> statement-breakpoint
-- Under Rekam Medis: what this patient sent and how it was answered, at any branch; only the active branch opens one.
CREATE FUNCTION public.online_check_history(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('doctor','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read records' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'at', c.created_at, 'timezone', b.timezone, 'branch', b.name, 'here', c.branch_id = a.branch_id, 'answered_at', c.answered_at,
             'complaint', CASE WHEN c.branch_id = a.branch_id THEN c.answers ->> 'keluhan' END, 'red', cardinality(c.red) > 0,
             'reply', CASE WHEN c.branch_id = a.branch_id THEN w.reply END, 'outcome', w.outcome, 'by', s.display_name) ORDER BY c.created_at DESC)
      FROM public.online_checks c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
      LEFT JOIN LATERAL (SELECT q.outcome, q.reply, q.signed_by FROM public.online_check_answers q WHERE q.tenant_id = c.tenant_id AND q.check_id = c.id ORDER BY q.version DESC LIMIT 1) w ON true
      LEFT JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = w.signed_by
     WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient)))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_history(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_history(uuid) TO clinic_app;--> statement-breakpoint

-- The call after a sign of danger. Not reached: the call stays open and the try is written down. Reached: the doctor has the hours of SET-51 to answer.
CREATE FUNCTION public.online_check_call(p_key text, p_check uuid, p_reached boolean, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.online_checks;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('fo_cashier','nurse','doctor','facility_head','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record this call' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.online_checks x WHERE x.tenant_id = a.tenant_id AND x.id = p_check AND x.branch_id = a.branch_id AND cardinality(x.red) > 0 FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: call not found' USING ERRCODE = 'P0002';
  ELSIF c.called_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: called_already' USING ERRCODE = '55000';
  ELSIF p_reached IS NULL OR length(coalesce(v_note, 'tidak')) NOT BETWEEN 3 AND 500 OR p_reached AND v_note IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: call' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.online_check_calls (tenant_id, check_id, reached, note, by_staff_id, by_role, command_key) VALUES (c.tenant_id, c.id, p_reached, v_note, a.staff_id, a.role, p_key);
  IF p_reached THEN
    UPDATE public.online_checks SET called_at = clock_timestamp(), due_at = clock_timestamp() + make_interval(hours => (public.followup_setting(c.tenant_id, 'SET-51', clock_timestamp()) ->> 'jam')::integer) WHERE tenant_id = c.tenant_id AND id = c.id;
    PERFORM public.notification_settle(c.tenant_id, c.id, '{online_check_red,online_check_late}', true);
    IF c.answered_at IS NULL THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by) VALUES (c.tenant_id, 'online_check_new', 'doctor', c.branch_id, 'online_check', c.id, a.staff_id);
    END IF;
  END IF;
  PERFORM public.audit_append('settings_change', 'online_check', c.id, 'success', CASE WHEN p_reached THEN 'online_check_called' ELSE 'online_check_not_reached' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_call(text, uuid, boolean, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_call(text, uuid, boolean, text) TO clinic_app;--> statement-breakpoint

-- The signed answer of a doctor of the branch, with the second factor as record_sign. `p_seen`: how many answers stood there; another one since is not written over.
CREATE FUNCTION public.online_check_answer(p_key text, p_check uuid, p_seen integer, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.exam_actor();
  c public.online_checks;
  v_outcome text := p ->> 'outcome';
  v_version integer;
  v_complaint uuid;
  v_request uuid;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.auth_user u ON u.id = m.account_id AND u.two_factor_enabled
                  WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: second_factor_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.online_checks x WHERE x.tenant_id = a.tenant_id AND x.id = p_check AND x.branch_id = a.branch_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: online check not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - '{outcome,reply,routine,note,meeting_url,meeting_at,triage}'::text[] <> '{}'::jsonb OR coalesce(v_outcome, '') NOT IN ('lanjut','ubah','datang','keluhan')
     OR EXISTS (SELECT 1 FROM jsonb_each(p) e WHERE jsonb_typeof(e.value) <> 'string') OR length(btrim(coalesce(p ->> 'reply', ''))) NOT BETWEEN 10 AND 1500
     OR (v_outcome = 'ubah' OR p ? 'routine') AND length(btrim(coalesce(p ->> 'routine', ''))) NOT BETWEEN 3 AND 1500 OR p ? 'note' AND length(btrim(p ->> 'note')) NOT BETWEEN 3 AND 1500
     OR p ? 'meeting_url' AND (length(p ->> 'meeting_url') > 500 OR p ->> 'meeting_url' !~ '^https://[^[:space:]]+$') OR p ? 'meeting_at' AND NOT p ? 'meeting_url'
     OR (v_outcome = 'keluhan') <> (p ? 'triage') OR p ? 'triage' AND p ->> 'triage' NOT IN ('merah','kuning','hijau') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: online_answer' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_version FROM public.online_check_answers w WHERE w.tenant_id = c.tenant_id AND w.check_id = c.id;
  IF v_version IS DISTINCT FROM p_seen THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: answered_already' USING ERRCODE = '55000';
  END IF;
  IF v_outcome = 'keluhan' THEN
    IF EXISTS (SELECT 1 FROM public.online_check_answers w WHERE w.tenant_id = c.tenant_id AND w.check_id = c.id AND w.complaint_id IS NOT NULL) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: complaint_already' USING ERRCODE = '55000';
    END IF;
    v_complaint := public.complaint_flag(c.patient_id, jsonb_build_object('kind', 'klinis', 'source', 'staff_flag', 'triage', p ->> 'triage', 'summary', left('Cek Kondisi Online: ' || btrim(c.answers ->> 'keluhan'), 1000)));
  END IF;
  INSERT INTO public.online_check_answers (tenant_id, check_id, version, outcome, reply, routine, note, meeting_url, meeting_at, complaint_id, content_hash, signed_by, signed_as, command_key)
  VALUES (c.tenant_id, c.id, v_version + 1, v_outcome, btrim(p ->> 'reply'), btrim(p ->> 'routine'), btrim(p ->> 'note'), p ->> 'meeting_url', (p ->> 'meeting_at')::timestamptz, v_complaint,
          public.record_hash(jsonb_build_object('check_id', c.id, 'patient_id', c.patient_id, 'sent', c.answers, 'red', to_jsonb(c.red), 'sent_at', c.created_at, 'version', v_version + 1, 'answer', p,
            'photos', coalesce((SELECT jsonb_agg(encode(sha256(f.sealed), 'hex') ORDER BY f.position) FROM public.online_check_photos f WHERE f.tenant_id = c.tenant_id AND f.check_id = c.id), '[]'::jsonb))),
          a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  IF c.answered_at IS NULL THEN
    UPDATE public.online_checks SET answered_at = clock_timestamp() WHERE tenant_id = c.tenant_id AND id = c.id;
  END IF;
  IF v_outcome = 'datang' AND NOT EXISTS (SELECT 1 FROM public.patient_page_requests r WHERE r.tenant_id = c.tenant_id AND r.patient_id = c.patient_id AND r.kind = 'datang' AND r.done_at IS NULL) THEN
    INSERT INTO public.patient_page_requests (tenant_id, branch_id, patient_id, kind, command_key) VALUES (c.tenant_id, c.branch_id, c.patient_id, 'datang', 'cek:' || v_id) RETURNING id INTO v_request;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    SELECT c.tenant_id, 'patient_page_request', r, c.branch_id, 'patient_page_request', v_request, a.staff_id FROM unnest(ARRAY['fo_cashier','central_cs','manager']) r;
  END IF;
  -- A call that was not made yet stays open: an answer on a page is not a call.
  PERFORM public.notification_settle(c.tenant_id, c.id, CASE WHEN cardinality(c.red) > 0 AND c.called_at IS NULL THEN '{online_check_new}'::text[] ELSE '{online_check_new,online_check_late}'::text[] END, true);
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by) VALUES (c.tenant_id, 'online_check_answered', 'fo_cashier', c.branch_id, 'online_check', c.id, a.staff_id);
  PERFORM public.audit_append('sign', 'online_check', c.id, 'success', 'online_check_answered');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_answer(text, uuid, integer, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_answer(text, uuid, integer, jsonb) TO clinic_app;--> statement-breakpoint

-- Past its time without a call or an answer: doctors, responsible doctor and manager are told, once per time limit.
CREATE FUNCTION public.online_check_scan_tenant(p_tenant uuid, p_now timestamptz DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  c public.online_checks;
  v_now timestamptz := coalesce(p_now, clock_timestamp());
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'online_check_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  FOR c IN SELECT * FROM public.online_checks x WHERE x.tenant_id = p_tenant AND x.due_at <= v_now AND (x.answered_at IS NULL OR cardinality(x.red) > 0 AND x.called_at IS NULL)
              AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = x.tenant_id AND n.type = 'online_check_late' AND n.subject_id = x.id AND n.created_at >= x.due_at) ORDER BY x.due_at LOOP
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, created_at)
    SELECT c.tenant_id, 'online_check_late', r, c.branch_id, 'online_check', c.id, v_now FROM unnest(ARRAY['doctor','facility_head','manager']) r;
    UPDATE public.online_checks SET escalated_at = coalesce(escalated_at, v_now) WHERE tenant_id = c.tenant_id AND id = c.id;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.online_check_scan_tenant(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.online_check_scan_tenant(uuid, timestamptz) TO clinic_app;
