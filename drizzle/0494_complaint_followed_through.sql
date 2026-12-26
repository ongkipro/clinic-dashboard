-- 0494_complaint_followed_through: wgrowt (VF-2, PR-43)
-- A complaint is followed until the patient is content: the treatment or product it is about, photos under the photo rights, a log of each contact with the
-- day to call again, and a closing that asks "Sudah membaik menurut pasien?". Expand only: three append-only tables, one trigger that keeps a complaint
-- open while the patient's last answer is "belum", two notification types, new functions. No live function is replaced.
CREATE TABLE "complaint_subjects" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"execution_id" uuid,
	"dispensing_id" uuid,
	"set_by" uuid NOT NULL,
	"set_as" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "complaint_subjects_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "complaint_subjects_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "complaint_subjects_check" CHECK (num_nonnulls("complaint_subjects"."execution_id", "complaint_subjects"."dispensing_id") = 1 and "complaint_subjects"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "complaint_contacts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"reached" boolean NOT NULL,
	"better" text,
	"note" text,
	"next_on" date,
	"by_staff_id" uuid NOT NULL,
	"by_role" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "complaint_contacts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "complaint_contacts_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "complaint_contacts_check" CHECK ("complaint_contacts"."channel" in ('telepon','whatsapp','datang','rencana') and ("complaint_contacts"."better" is null or "complaint_contacts"."better" in ('ya','belum') and "complaint_contacts"."reached")
      and ("complaint_contacts"."channel" <> 'rencana' or not "complaint_contacts"."reached" and "complaint_contacts"."next_on" is not null) and ("complaint_contacts"."channel" <> 'datang' or "complaint_contacts"."reached")
      and ("complaint_contacts"."better" is distinct from 'belum' or "complaint_contacts"."next_on" is not null) and ("complaint_contacts"."note" is null or length(btrim("complaint_contacts"."note")) between 3 and 500)
      and "complaint_contacts"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE TABLE "complaint_photos" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"message_id" uuid,
	"area" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sealed" "bytea" NOT NULL,
	"added_by" uuid NOT NULL,
	"added_as" text NOT NULL,
	"command_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" uuid,
	"removed_reason" text,
	CONSTRAINT "complaint_photos_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "complaint_photos_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "complaint_photos_check" CHECK ("complaint_photos"."area" in ('face','body') and "complaint_photos"."content_type" in ('image/jpeg','image/png','image/webp') and "complaint_photos"."size_bytes" between 1 and 5242880
      and octet_length("complaint_photos"."sealed") = "complaint_photos"."size_bytes" + 96 and substring("complaint_photos"."sealed" from 1 for 4) = '\x4b4d4f31'::bytea and "complaint_photos"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and num_nonnulls("complaint_photos"."removed_at", "complaint_photos"."removed_by", "complaint_photos"."removed_reason") in (0, 3) and ("complaint_photos"."removed_reason" is null or length(btrim("complaint_photos"."removed_reason")) between 3 and 300))
);
--> statement-breakpoint
ALTER TABLE "complaint_subjects" ADD CONSTRAINT "complaint_subjects_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."complaint_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_subjects" ADD CONSTRAINT "complaint_subjects_execution_fk" FOREIGN KEY ("tenant_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_subjects" ADD CONSTRAINT "complaint_subjects_dispensing_fk" FOREIGN KEY ("tenant_id","dispensing_id") REFERENCES "public"."dispensings"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_subjects" ADD CONSTRAINT "complaint_subjects_set_by_fk" FOREIGN KEY ("tenant_id","set_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_contacts" ADD CONSTRAINT "complaint_contacts_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."complaint_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_contacts" ADD CONSTRAINT "complaint_contacts_by_fk" FOREIGN KEY ("tenant_id","by_staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_photos" ADD CONSTRAINT "complaint_photos_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."complaint_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_photos" ADD CONSTRAINT "complaint_photos_message_fk" FOREIGN KEY ("tenant_id","message_id") REFERENCES "public"."messages"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_photos" ADD CONSTRAINT "complaint_photos_added_by_fk" FOREIGN KEY ("tenant_id","added_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "complaint_photos" ADD CONSTRAINT "complaint_photos_removed_by_fk" FOREIGN KEY ("tenant_id","removed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "complaint_subjects_task_idx" ON "complaint_subjects" USING btree ("tenant_id","task_id","created_at");--> statement-breakpoint
CREATE INDEX "complaint_contacts_task_idx" ON "complaint_contacts" USING btree ("tenant_id","task_id","created_at");--> statement-breakpoint
CREATE INDEX "complaint_photos_task_idx" ON "complaint_photos" USING btree ("tenant_id","task_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "complaint_photos_message_key" ON "complaint_photos" USING btree ("tenant_id","task_id","message_id") WHERE "complaint_photos"."message_id" is not null and "complaint_photos"."removed_at" is null;--> statement-breakpoint
ALTER TABLE public.complaint_subjects ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.complaint_contacts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.complaint_photos ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.complaint_subjects, public.complaint_contacts, public.complaint_photos FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.complaint_subjects', 'tenant-shared', 'clinical', '{}', 'complaint_subject_set (src/modules/clinical/complaints/followed.ts)', 'the branches of the complaint'),
  ('public.complaint_contacts', 'tenant-shared', 'clinical', '{}', 'complaint_contact_add, complaint_close (src/modules/clinical/complaints/followed.ts)', 'the branches of the complaint'),
  ('public.complaint_photos', 'tenant-shared', 'clinical', '{}', 'complaint_photo_add, complaint_photo_remove (src/modules/clinical/complaints/followed.ts)', 'the branches of the complaint');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.complaint_subjects', 'never'), ('public.complaint_contacts', 'never'), ('public.complaint_photos', 'never');--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('complaint_contact_due', 'Hubungi lagi pasien yang melaporkan keluhan', '{fo_cashier,central_cs,bc,doctor,nurse,pharmacist,facility_head,manager}', '{complaint_task}', false),
  ('complaint_contact_late', 'Pasien dengan keluhan belum dihubungi lagi', '{manager,facility_head}', '{complaint_task}', false);--> statement-breakpoint

CREATE FUNCTION public.complaint_followed_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'complaint history is never deleted' USING ERRCODE = '42501';
  END IF;
  -- a photo is taken off the complaint with a reason; everything else never changes
  IF TG_OP = 'UPDATE' AND (TG_TABLE_NAME <> 'complaint_photos' OR to_jsonb(OLD) ->> 'removed_at' IS NOT NULL
     OR to_jsonb(NEW) - '{removed_at,removed_by,removed_reason}'::text[] IS DISTINCT FROM to_jsonb(OLD) - '{removed_at,removed_by,removed_reason}'::text[]) THEN
    RAISE EXCEPTION 'complaint history never changes' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_followed_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER complaint_subjects_guard BEFORE INSERT OR UPDATE OR DELETE ON public.complaint_subjects FOR EACH ROW EXECUTE FUNCTION public.complaint_followed_guard();--> statement-breakpoint
ALTER TABLE public.complaint_subjects ENABLE ALWAYS TRIGGER complaint_subjects_guard;--> statement-breakpoint
CREATE TRIGGER complaint_contacts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.complaint_contacts FOR EACH ROW EXECUTE FUNCTION public.complaint_followed_guard();--> statement-breakpoint
ALTER TABLE public.complaint_contacts ENABLE ALWAYS TRIGGER complaint_contacts_guard;--> statement-breakpoint
CREATE TRIGGER complaint_photos_guard BEFORE INSERT OR UPDATE OR DELETE ON public.complaint_photos FOR EACH ROW EXECUTE FUNCTION public.complaint_followed_guard();--> statement-breakpoint
ALTER TABLE public.complaint_photos ENABLE ALWAYS TRIGGER complaint_photos_guard;--> statement-breakpoint
CREATE TRIGGER complaint_subjects_no_truncate BEFORE TRUNCATE ON public.complaint_subjects FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.complaint_subjects ENABLE ALWAYS TRIGGER complaint_subjects_no_truncate;--> statement-breakpoint
CREATE TRIGGER complaint_contacts_no_truncate BEFORE TRUNCATE ON public.complaint_contacts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.complaint_contacts ENABLE ALWAYS TRIGGER complaint_contacts_no_truncate;--> statement-breakpoint
CREATE TRIGGER complaint_photos_no_truncate BEFORE TRUNCATE ON public.complaint_photos FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.complaint_photos ENABLE ALWAYS TRIGGER complaint_photos_no_truncate;--> statement-breakpoint

-- What the patient last said counts for every way a complaint is closed: "belum" keeps it open, until "ya", or two tries after it that did not reach the patient.
CREATE FUNCTION public.complaint_not_better() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.complaint_contacts;
BEGIN
  SELECT * INTO c FROM public.complaint_contacts x WHERE x.tenant_id = NEW.tenant_id AND x.task_id = NEW.id AND x.better IS NOT NULL ORDER BY x.created_at DESC, x.id DESC LIMIT 1;
  IF c.better = 'belum' AND (SELECT count(*) FROM public.complaint_contacts x WHERE x.tenant_id = NEW.tenant_id AND x.task_id = NEW.id AND NOT x.reached AND x.channel <> 'rencana'
                               AND (x.created_at, x.id) > (c.created_at, c.id)) < 2 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_better' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_not_better() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER complaint_tasks_not_better BEFORE UPDATE OF state ON public.complaint_tasks FOR EACH ROW WHEN (NEW.state = 'resolved' AND OLD.state <> 'resolved') EXECUTE FUNCTION public.complaint_not_better();--> statement-breakpoint
ALTER TABLE public.complaint_tasks ENABLE ALWAYS TRIGGER complaint_tasks_not_better;--> statement-breakpoint
-- The reminder leaves the bell when somebody wrote down the next contact, or the complaint is closed (as 0288).
CREATE FUNCTION public.complaint_contact_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM public.notification_settle(NEW.tenant_id, CASE WHEN TG_TABLE_NAME = 'complaint_tasks' THEN NEW.id ELSE (to_jsonb(NEW) ->> 'task_id')::uuid END, '{complaint_contact_due,complaint_contact_late}', true);
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_contact_settle() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER complaint_contacts_settle AFTER INSERT ON public.complaint_contacts FOR EACH ROW EXECUTE FUNCTION public.complaint_contact_settle();--> statement-breakpoint
CREATE TRIGGER complaint_tasks_contact_settle AFTER UPDATE OF state ON public.complaint_tasks FOR EACH ROW WHEN (NEW.state = 'resolved' AND OLD.state <> 'resolved') EXECUTE FUNCTION public.complaint_contact_settle();--> statement-breakpoint

-- One complaint as the acting person sees it: the rule of complaint_get (0257). content: a handler of the kind (the owner: service complaints); otherwise only who
-- reported it, without the words. No lock: pages only read.
CREATE FUNCTION public.complaint_view(p_task uuid, OUT a_tenant uuid, OUT a_staff uuid, OUT a_role text, OUT a_branch uuid, OUT content boolean, OUT t public.complaint_tasks)
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a_tenant, a_staff, a_role, a_branch FROM public.approval_actor() x;
  IF a_role NOT IN ('fo_cashier','central_cs','bc','doctor','nurse','pharmacist','facility_head','manager','owner') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Keluhan' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot read clinical data now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a_tenant AND x.id = p_task;
  content := FOUND AND public.complaint_sees(a_role, t);
  IF t.id IS NULL OR NOT (public.app_branch_allowed(t.branch_id) OR t.received_branch_id IS NOT NULL AND public.app_branch_allowed(t.received_branch_id))
     OR a_branch IS NOT NULL AND t.branch_id <> a_branch AND t.received_branch_id IS DISTINCT FROM a_branch
     OR NOT content AND (t.flagged_by <> a_staff OR a_role = 'owner') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_view(uuid) FROM PUBLIC;--> statement-breakpoint

-- What was done or handed to this patient in the half year before the complaint (and since): only a finished treatment or a handed product can be what it is about.
CREATE FUNCTION public.complaint_subject_rows(t public.complaint_tasks) RETURNS TABLE (kind text, id uuid, name text, item_id uuid, on_date date, branch_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  WITH who AS (SELECT public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, t.patient_id)) AS ids),
  v AS MATERIALIZED (SELECT x.id FROM public.visits x, who WHERE x.tenant_id = t.tenant_id AND x.patient_id = ANY (who.ids) AND x.checked_in_at > t.created_at - interval '200 days')
  SELECT 'tindakan', e.id, cv.name, cv.item_id, public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at), e.branch_id
    FROM v JOIN public.treatment_executions e ON e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.state = 'finished'
    JOIN public.plan_items p ON p.tenant_id = e.tenant_id AND p.id = e.plan_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
   WHERE e.finished_at > t.created_at - interval '180 days'
  UNION ALL
  SELECT 'produk', d.id, lb.name, si.catalog_item_id, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), d.branch_id
    FROM who, public.dispensings d
    JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
    CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
   WHERE d.tenant_id = t.tenant_id AND d.state = 'handed' AND d.handed_at > t.created_at - interval '180 days'
     AND (d.patient_id = ANY (who.ids) OR d.visit_id IN (SELECT v.id FROM v))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_subject_rows(public.complaint_tasks) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.complaint_subject_one(s public.complaint_subjects) RETURNS TABLE (kind text, id uuid, name text, item_id uuid, on_date date, branch_id uuid)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT 'tindakan', e.id, cv.name, cv.item_id, public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at), e.branch_id
    FROM public.treatment_executions e
    JOIN public.plan_items p ON p.tenant_id = e.tenant_id AND p.id = e.plan_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = p.tenant_id AND cv.id = p.catalog_version_id
   WHERE e.tenant_id = s.tenant_id AND e.id = s.execution_id
  UNION ALL
  SELECT 'produk', d.id, lb.name, si.catalog_item_id, public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at), d.branch_id
    FROM public.dispensings d
    JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
    CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
   WHERE d.tenant_id = s.tenant_id AND d.id = s.dispensing_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_subject_one(public.complaint_subjects) FROM PUBLIC;--> statement-breakpoint
-- The batches behind it: what was handed over, or what the treatment used up.
CREATE FUNCTION public.complaint_batches(s public.complaint_subjects) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('id', b.id, 'item', lb.name, 'batch_no', b.batch_no, 'expiry', b.expiry)), '[]'::jsonb)
    FROM (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = s.tenant_id AND l.dispensing_id = s.dispensing_id
          UNION SELECT m.batch_id FROM public.treatment_executions e JOIN public.material_consumption_lines m ON m.tenant_id = e.tenant_id AND m.request_id = e.material_request_id
                 WHERE e.tenant_id = s.tenant_id AND e.id = s.execution_id AND m.batch_id IS NOT NULL) x
    JOIN public.stock_batches b ON b.tenant_id = s.tenant_id AND b.id = x.batch_id
    JOIN public.stock_items si ON si.tenant_id = b.tenant_id AND si.id = b.item_id
    CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_batches(public.complaint_subjects) FROM PUBLIC;--> statement-breakpoint

-- Everything around a complaint that complaint_get does not know. Without the content right: the dates and who called, never a note, the answer about the skin, a
-- batch or a photo. can_subject: who may name the treatment or product (the handlers; the cashier and BC who reported it, they see the visit's treatments anyway).
CREATE FUNCTION public.complaint_followed(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_view(p_task);
  t public.complaint_tasks;
  s public.complaint_subjects;
  n public.complaint_contacts;
  v_photos boolean;
  v_names boolean;
  v_today date;
BEGIN
  t := a.t;
  v_names := a.content OR a.a_role IN ('fo_cashier','bc');
  v_photos := t.kind = 'klinis' AND (public.media_readable(t.tenant_id, t.branch_id, 'photo') OR t.received_branch_id IS NOT NULL AND public.media_readable(t.tenant_id, t.received_branch_id, 'photo'));
  v_today := public.safety_today(t.tenant_id, t.branch_id);
  SELECT * INTO s FROM public.complaint_subjects x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1;
  SELECT * INTO n FROM public.complaint_contacts x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1;
  RETURN jsonb_build_object(
    'can_act', a.a_role <> 'owner' AND public.tenant_capability('existing_appointment'), 'can_subject', v_names AND a.a_role <> 'owner',
    'today', v_today, 'next_on', CASE WHEN t.state <> 'resolved' THEN n.next_on END, 'next_late', t.state <> 'resolved' AND coalesce(n.next_on < v_today, false),
    'photo_consent', public.consent_active(t.patient_id, 'clinical_photo'), 'photo_reader', v_photos,
    'unreached', (SELECT count(*) FROM public.complaint_contacts x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id AND NOT x.reached AND x.channel <> 'rencana'
                     AND x.created_at > coalesce((SELECT max(y.created_at) FROM public.complaint_contacts y WHERE y.tenant_id = t.tenant_id AND y.task_id = t.id AND y.reached), '-infinity')),
    'subject', CASE WHEN v_names AND s.id IS NOT NULL THEN (
        SELECT jsonb_build_object('kind', r.kind, 'id', r.id, 'name', r.name, 'on', r.on_date, 'branch_name', b.name, 'batches', CASE WHEN a.content THEN public.complaint_batches(s) ELSE '[]'::jsonb END)
          FROM public.complaint_subject_one(s) r JOIN public.branches b ON b.tenant_id = s.tenant_id AND b.id = r.branch_id) END,
    'options', CASE WHEN v_names AND a.a_role <> 'owner' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('kind', o.kind, 'id', o.id, 'name', o.name, 'on', o.on_date) ORDER BY o.on_date DESC, o.name, o.id)
        FROM (SELECT * FROM public.complaint_subject_rows(t) r ORDER BY r.on_date DESC, r.name, r.id LIMIT 40) o), '[]'::jsonb) ELSE '[]'::jsonb END,
    'contacts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'channel', c.channel, 'reached', c.reached, 'next_on', c.next_on, 'by_name', st.display_name, 'by_role', c.by_role, 'at', c.created_at)
          || CASE WHEN a.content OR c.by_staff_id = a.a_staff THEN jsonb_build_object('better', c.better, 'note', c.note) ELSE '{}'::jsonb END ORDER BY c.created_at DESC, c.id DESC)
        FROM public.complaint_contacts c JOIN public.staff st ON st.tenant_id = c.tenant_id AND st.id = c.by_staff_id WHERE c.tenant_id = t.tenant_id AND c.task_id = t.id), '[]'::jsonb),
    'photo_count', (SELECT count(*) FROM public.complaint_photos p WHERE p.tenant_id = t.tenant_id AND p.task_id = t.id AND p.removed_at IS NULL),
    'photos', CASE WHEN v_photos THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'area', p.area, 'from_chat', p.message_id IS NOT NULL, 'at', p.created_at, 'by_name', st.display_name,
          'mine', p.added_by = a.a_staff) ORDER BY p.created_at, p.id)
        FROM public.complaint_photos p JOIN public.staff st ON st.tenant_id = p.tenant_id AND st.id = p.added_by
       WHERE p.tenant_id = t.tenant_id AND p.task_id = t.id AND p.removed_at IS NULL AND public.media_area_open(p.tenant_id, t.branch_id, t.patient_id, p.area, p.added_by)), '[]'::jsonb) ELSE '[]'::jsonb END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_followed(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_followed(uuid) TO clinic_app;--> statement-breakpoint

-- A writer on one complaint: a handler at the branch bound now, or who reported it.
CREATE FUNCTION public.complaint_writer(p_task uuid, OUT a_tenant uuid, OUT a_staff uuid, OUT a_role text, OUT a_branch uuid, OUT content boolean, OUT t public.complaint_tasks)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v record;
BEGIN
  PERFORM public.complaint_actor(); -- the clinic's lock, the role and the state of the clinic
  v := public.complaint_view(p_task);
  a_tenant := v.a_tenant; a_staff := v.a_staff; a_role := v.a_role; a_branch := v.a_branch; content := v.content;
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a_tenant AND x.id = p_task FOR UPDATE;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_writer(uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.complaint_subject_set(p_key text, p_task uuid, p_kind text, p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_writer(p_task);
  t public.complaint_tasks := a.t;
BEGIN
  IF NOT a.content AND a.a_role NOT IN ('fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not name the treatment' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.complaint_subject_rows(t) r WHERE r.kind = p_kind AND r.id = p_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: subject not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.complaint_subjects (tenant_id, task_id, execution_id, dispensing_id, set_by, set_as, command_key)
  VALUES (t.tenant_id, t.id, CASE WHEN p_kind = 'tindakan' THEN p_id END, CASE WHEN p_kind = 'produk' THEN p_id END, a.a_staff, a.a_role, p_key);
  PERFORM public.audit_append('settings_change', 'complaint_task', t.id, 'success', 'complaint_subject');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_subject_set(text, uuid, text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_subject_set(text, uuid, text, uuid) TO clinic_app;--> statement-breakpoint

-- One line of the contact log. p: {channel, reached, better?, note?, next_on?}. A patient who was not reached, or is not better, always gets a next day.
CREATE FUNCTION public.complaint_contact_add(p_key text, p_task uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_writer(p_task);
  t public.complaint_tasks := a.t;
  v_next date;
  v_today date := public.safety_today(t.tenant_id, t.branch_id);
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
BEGIN
  IF t.state = 'resolved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: resolved' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'channel' - 'reached' - 'better' - 'note' - 'next_on' <> '{}'::jsonb OR jsonb_typeof(p -> 'reached') IS DISTINCT FROM 'boolean'
     OR coalesce(p ->> 'channel', '') NOT IN ('telepon','whatsapp','datang','rencana') OR p ? 'better' AND coalesce(p ->> 'better', '') NOT IN ('ya','belum')
     OR p ? 'next_on' AND coalesce(p ->> 'next_on', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR length(v_note) NOT BETWEEN 3 AND 500
     OR p ? 'better' AND NOT (p ->> 'reached')::boolean OR p ->> 'channel' = 'rencana' AND (p ->> 'reached')::boolean OR p ->> 'channel' = 'datang' AND NOT (p ->> 'reached')::boolean THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: contact' USING ERRCODE = '22023';
  END IF;
  v_next := (p ->> 'next_on')::date;
  IF v_next IS NULL AND (NOT (p ->> 'reached')::boolean OR p ->> 'better' = 'belum') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: next_on_required' USING ERRCODE = '22023';
  END IF;
  IF v_next < v_today OR v_next > v_today + 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: next_on' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.complaint_contacts (tenant_id, task_id, channel, reached, better, note, next_on, by_staff_id, by_role, command_key)
  VALUES (t.tenant_id, t.id, p ->> 'channel', (p ->> 'reached')::boolean, p ->> 'better', v_note, v_next, a.a_staff, a.a_role, p_key);
  PERFORM public.audit_append('settings_change', 'complaint_task', t.id, 'success', 'complaint_contact');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_contact_add(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_contact_add(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- Selesaikan with the question "Sudah membaik menurut pasien?". ya: the answer is written down and complaint_resolve closes it by its own rules; belum: the answer and
-- the next day are written down and the complaint stays open; tidak_terhubung: only after two tries in a row. True: closed.
CREATE FUNCTION public.complaint_close(p_key text, p_task uuid, p_outcome text, p_note text, p_seen text, p_better text, p_channel text, p_next date) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_writer(p_task);
  t public.complaint_tasks := a.t;
BEGIN
  IF NOT a.content OR a.a_role = 'owner' THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_better, '') NOT IN ('ya','belum','tidak_terhubung') OR p_better <> 'tidak_terhubung' AND coalesce(p_channel, '') NOT IN ('telepon','whatsapp','datang') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: better_required' USING ERRCODE = '22023';
  END IF;
  IF p_better = 'belum' THEN
    PERFORM public.complaint_contact_add(p_key, p_task, jsonb_strip_nulls(jsonb_build_object('channel', p_channel, 'reached', true, 'better', 'belum', 'note', left(nullif(btrim(coalesce(p_note, '')), ''), 500), 'next_on', p_next)));
    RETURN false;
  END IF;
  IF p_better = 'ya' THEN
    IF t.state = 'resolved' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: resolved' USING ERRCODE = '55000';
    END IF;
    INSERT INTO public.complaint_contacts (tenant_id, task_id, channel, reached, better, by_staff_id, by_role, command_key) VALUES (t.tenant_id, t.id, p_channel, true, 'ya', a.a_staff, a.a_role, p_key);
  ELSIF (SELECT count(*) FROM public.complaint_contacts x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id AND NOT x.reached AND x.channel <> 'rencana'
           AND x.created_at > coalesce((SELECT max(y.created_at) FROM public.complaint_contacts y WHERE y.tenant_id = t.tenant_id AND y.task_id = t.id AND y.reached), '-infinity')) < 2 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: two_tries_first' USING ERRCODE = '55000';
  END IF;
  IF t.kind = 'klinis' THEN
    PERFORM public.complaint_resolve(p_task, p_outcome, p_note, p_seen);
  ELSE
    PERFORM public.complaint_resolve(p_task, p_outcome, p_note);
  END IF;
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_close(text, uuid, text, text, text, text, text, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_close(text, uuid, text, text, text, text, text, date) TO clinic_app;--> statement-breakpoint

-- Photos of the reaction. Taken now: who may take photos (BC, doctor, nurse; 0072, 0271). From the chat: who reads that chat and reports or handles the complaint.
-- Always with the patient's photo consent, on an open clinical complaint, at most eight. An intimate area is never kept here: that is for the doctor at a visit.
CREATE FUNCTION public.complaint_photo_add(p_key text, p_task uuid, p_message uuid, p_area text, p_type text, p_size integer, p_sealed bytea) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_writer(p_task);
  t public.complaint_tasks := a.t;
  v_id uuid;
BEGIN
  IF t.kind <> 'klinis' OR coalesce(p_area, '') NOT IN ('face','body') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: photo' USING ERRCODE = '22023';
  END IF;
  IF p_message IS NULL AND a.a_role NOT IN ('bc','doctor','nurse') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not take photos' USING ERRCODE = '42501';
  END IF;
  IF a.a_role = 'bc' AND NOT public.media_area_open(t.tenant_id, a.a_branch, NULL, p_area, NULL) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: bc_face_only' USING ERRCODE = '42501';
  END IF;
  IF t.state = 'resolved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: resolved' USING ERRCODE = '55000';
  END IF;
  IF p_message IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.complaint_chat_rows(a.a_role, t) c WHERE c.id = p_message) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: message not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.consent_active(t.patient_id, 'clinical_photo') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: no_photo_consent' USING ERRCODE = '42501';
  END IF;
  IF (SELECT count(*) FROM public.complaint_photos p WHERE p.tenant_id = t.tenant_id AND p.task_id = t.id AND p.removed_at IS NULL) >= 8 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: photos_full' USING ERRCODE = '55000';
  END IF;
  IF p_message IS NOT NULL AND EXISTS (SELECT 1 FROM public.complaint_photos p WHERE p.tenant_id = t.tenant_id AND p.task_id = t.id AND p.message_id = p_message AND p.removed_at IS NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: photo_there' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.complaint_photos (tenant_id, task_id, message_id, area, content_type, size_bytes, sealed, added_by, added_as, command_key)
  VALUES (t.tenant_id, t.id, p_message, p_area, p_type, p_size, p_sealed, a.a_staff, a.a_role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'complaint_photo', v_id, 'success', 'complaint_photo_added');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_photo_add(text, uuid, uuid, text, text, integer, bytea) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_photo_add(text, uuid, uuid, text, text, integer, bytea) TO clinic_app;--> statement-breakpoint

-- The photos in this patient's chats of the last 60 days that the acting person may read in Pesan.
CREATE FUNCTION public.complaint_chat_rows(p_role text, t public.complaint_tasks) RETURNS TABLE (id uuid, at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.id, coalesce(m.provider_at, m.created_at) FROM public.conversations c JOIN public.messages m ON m.tenant_id = c.tenant_id AND m.conversation_id = c.id
   WHERE p_role IN ('central_cs','fo_cashier','bc') AND c.tenant_id = t.tenant_id AND public.inbox_readable(c.tenant_id, c.branch_id)
     AND c.patient_id = ANY (public.patient_cluster(t.tenant_id, public.patient_canonical(t.tenant_id, t.patient_id)))
     AND m.direction = 'in' AND m.kind = 'media' AND m.clearing_id IS NULL AND m.media_mime_type ~* '^image/(jpeg|png|webp)' AND m.created_at > t.created_at - interval '60 days'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_chat_rows(text, public.complaint_tasks) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.complaint_chat_photos(p_task uuid) RETURNS TABLE (id uuid, at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_view(p_task);
  t public.complaint_tasks := a.t;
BEGIN
  IF t.kind = 'klinis' AND t.state <> 'resolved' THEN
    RETURN QUERY SELECT c.id, c.at FROM public.complaint_chat_rows(a.a_role, t) c
      WHERE NOT EXISTS (SELECT 1 FROM public.complaint_photos p WHERE p.tenant_id = t.tenant_id AND p.task_id = t.id AND p.message_id = c.id AND p.removed_at IS NULL) ORDER BY c.at DESC LIMIT 12;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_chat_photos(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_chat_photos(uuid) TO clinic_app;--> statement-breakpoint

-- One photo: who sees the complaint and may open clinical photos of this area at one of its branches. Each opening stands in the audit log.
CREATE FUNCTION public.complaint_photo_open(p_photo uuid) RETURNS TABLE (content_type text, sealed bytea, seal_key text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p public.complaint_photos;
  a record;
  t public.complaint_tasks;
BEGIN
  SELECT * INTO p FROM public.complaint_photos x WHERE x.tenant_id = public.app_tenant_id() AND x.id = p_photo AND x.removed_at IS NULL;
  a := public.complaint_view(p.task_id);
  t := a.t;
  IF NOT (public.media_readable(t.tenant_id, t.branch_id, 'photo') OR t.received_branch_id IS NOT NULL AND public.media_readable(t.tenant_id, t.received_branch_id, 'photo'))
     OR NOT public.media_area_open(t.tenant_id, t.branch_id, t.patient_id, p.area, p.added_by) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: photo not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'complaint_photo', p.id, 'success');
  RETURN QUERY SELECT p.content_type, p.sealed, p.command_key;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_photo_open(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_photo_open(uuid) TO clinic_app;--> statement-breakpoint
-- A photo put on the wrong complaint is taken off with a reason; the row and its bytes stay as history and nobody opens it any more.
CREATE FUNCTION public.complaint_photo_remove(p_photo uuid, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  p public.complaint_photos;
  a record;
BEGIN
  SELECT * INTO p FROM public.complaint_photos x WHERE x.tenant_id = public.app_tenant_id() AND x.id = p_photo;
  a := public.complaint_writer(p.task_id);
  IF p.added_by <> a.a_staff AND a.a_role NOT IN ('doctor','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not your photo' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  UPDATE public.complaint_photos SET removed_at = clock_timestamp(), removed_by = a.a_staff, removed_reason = btrim(p_reason) WHERE tenant_id = a.a_tenant AND id = p.id AND removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: removed' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'complaint_photo', p.id, 'success', 'complaint_photo_removed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_photo_remove(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_photo_remove(uuid, text) TO clinic_app;--> statement-breakpoint

-- Hubungi lagi: the open complaints with a day to call. The handlers and who reported it; the manager and the responsible doctor see every one of their branch, a clinical
-- one without its words, so that nobody is forgotten. opens: the complaint page answers this person.
CREATE FUNCTION public.complaint_contacts_due() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs','bc','doctor','nurse','pharmacist','facility_head','manager','owner') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Keluhan' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot read clinical data now' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'branch_name', b.name, 'next_on', c.next_on, 'by_name', st.display_name,
      'days', c.next_on - d.today, 'opens', public.complaint_sees(a.role, t) OR t.flagged_by = a.staff_id AND a.role <> 'owner') ORDER BY c.next_on, pt.full_name, t.id)
    FROM public.complaint_tasks t
    CROSS JOIN LATERAL (SELECT x.next_on, x.by_staff_id FROM public.complaint_contacts x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) c
    CROSS JOIN LATERAL (SELECT public.safety_today(t.tenant_id, t.branch_id) AS today) d
    JOIN public.branches b ON b.tenant_id = t.tenant_id AND b.id = t.branch_id
    JOIN public.patients pt ON pt.tenant_id = t.tenant_id AND pt.id = public.patient_canonical(t.tenant_id, t.patient_id)
    JOIN public.staff st ON st.tenant_id = t.tenant_id AND st.id = c.by_staff_id
   WHERE t.tenant_id = a.tenant_id AND t.state <> 'resolved' AND c.next_on IS NOT NULL
     AND (public.app_branch_allowed(t.branch_id) OR t.received_branch_id IS NOT NULL AND public.app_branch_allowed(t.received_branch_id))
     AND (a.branch_id IS NULL OR a.branch_id IN (t.branch_id, t.received_branch_id))
     AND (public.complaint_sees(a.role, t) OR t.flagged_by = a.staff_id OR a.role IN ('manager','facility_head','owner'))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_contacts_due() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_contacts_due() TO clinic_app;--> statement-breakpoint

-- "Ada keluhan terbuka" beside a patient, for everyone who receives or treats them, at every branch of the clinic: only that there is one. open_id: a complaint
-- this person may open. A role that does not meet patients gets no row.
CREATE FUNCTION public.complaint_open_marks(p_patients uuid[]) RETURNS TABLE (patient_id uuid, open_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','facility_head','manager') OR NOT public.tenant_capability('clinical_read') THEN
    RETURN;
  END IF;
  IF cardinality(p_patients) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patients' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    WITH o AS MATERIALIZED (SELECT public.patient_canonical(t.tenant_id, t.patient_id) AS canon, t.id, t.created_at,
           (public.complaint_sees(a.role, t) OR t.flagged_by = a.staff_id) AND (a.branch_id IS NULL OR a.branch_id IN (t.branch_id, t.received_branch_id)) AS mine
        FROM public.complaint_tasks t WHERE t.tenant_id = a.tenant_id AND t.state <> 'resolved')
    SELECT w.id, (array_agg(o.id ORDER BY o.created_at DESC) FILTER (WHERE o.mine))[1]
      FROM (SELECT DISTINCT x AS id FROM unnest(p_patients) x) w JOIN public.patients p ON p.tenant_id = a.tenant_id AND p.id = w.id JOIN o ON o.canon = public.patient_canonical(a.tenant_id, w.id)
     GROUP BY w.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_open_marks(uuid[]) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_open_marks(uuid[]) TO clinic_app;--> statement-breakpoint

-- Keluhan of one month per treatment, product and batch: numbers only, no patient. `done`: how often it was given in that month, so that a number can be weighed.
CREATE FUNCTION public.complaint_recap(p_month date, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_branch uuid;
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month')::date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','facility_head','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the count' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot read clinical data now' USING ERRCODE = '42501';
  END IF;
  IF p_month IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_branch := coalesce(a.branch_id, p_branch);
  IF v_branch IS NOT NULL AND (a.branch_id IS NOT NULL AND p_branch <> a.branch_id OR NOT public.app_branch_allowed(v_branch)
       OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (
    WITH c AS MATERIALIZED (
      SELECT t.id, t.kind, t.state, s.sub, r.kind AS what, r.item_id, r.name
        FROM public.complaint_tasks t
        LEFT JOIN LATERAL (SELECT x AS sub FROM public.complaint_subjects x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) s ON true
        LEFT JOIN LATERAL public.complaint_subject_one(s.sub) r ON true
       WHERE t.tenant_id = a.tenant_id AND (v_branch IS NULL OR t.branch_id = v_branch) AND t.created_at > v_from - interval '2 days' AND t.created_at < v_to + interval '2 days'
         AND public.stock_local_date(t.tenant_id, t.branch_id, t.created_at) >= v_from AND public.stock_local_date(t.tenant_id, t.branch_id, t.created_at) < v_to),
    lot AS (SELECT c.what, c.item_id, b ->> 'item' AS item, b ->> 'batch_no' AS batch_no, count(DISTINCT c.id) AS n
              FROM c CROSS JOIN LATERAL jsonb_array_elements(public.complaint_batches(c.sub)) b WHERE c.item_id IS NOT NULL GROUP BY 1, 2, 3, 4)
    SELECT jsonb_build_object('month', v_from, 'total', (SELECT count(*) FROM c), 'klinis', (SELECT count(*) FROM c WHERE c.kind = 'klinis'), 'open', (SELECT count(*) FROM c WHERE c.state <> 'resolved'),
      'unnamed', (SELECT count(*) FROM c WHERE c.item_id IS NULL),
      'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('what', g.what, 'item_id', g.item_id, 'name', g.name, 'complaints', g.n, 'open', g.open,
          'done', CASE WHEN g.what = 'tindakan' THEN (SELECT count(*) FROM public.treatment_executions e JOIN public.plan_items p ON p.tenant_id = e.tenant_id AND p.id = e.plan_item_id
                       JOIN public.catalog_versions v ON v.tenant_id = p.tenant_id AND v.id = p.catalog_version_id AND v.item_id = g.item_id
                      WHERE e.tenant_id = a.tenant_id AND e.state = 'finished' AND (v_branch IS NULL OR e.branch_id = v_branch) AND e.finished_at > v_from - interval '2 days' AND e.finished_at < v_to + interval '2 days'
                        AND public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at) >= v_from AND public.stock_local_date(e.tenant_id, e.branch_id, e.finished_at) < v_to)
                  ELSE (SELECT count(*) FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND si.catalog_item_id = g.item_id
                      WHERE d.tenant_id = a.tenant_id AND d.state = 'handed' AND (v_branch IS NULL OR d.branch_id = v_branch) AND d.handed_at > v_from - interval '2 days' AND d.handed_at < v_to + interval '2 days'
                        AND public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) >= v_from AND public.stock_local_date(d.tenant_id, d.branch_id, d.handed_at) < v_to) END,
          'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('item', l.item, 'batch_no', l.batch_no, 'complaints', l.n) ORDER BY l.n DESC, l.item, l.batch_no) FROM lot l
                                WHERE l.what = g.what AND l.item_id = g.item_id), '[]'::jsonb)) ORDER BY g.n DESC, g.name)
        FROM (SELECT c.what, c.item_id, max(c.name) AS name, count(*) AS n, count(*) FILTER (WHERE c.state <> 'resolved') AS open FROM c WHERE c.item_id IS NOT NULL GROUP BY 1, 2) g), '[]'::jsonb)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_recap(date, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_recap(date, uuid) TO clinic_app;--> statement-breakpoint

-- The daily reminder: on the day, who planned the call; from the day after, the manager and the responsible doctor. Once per planned call: a new line in the log
-- starts anew.
CREATE FUNCTION public.complaint_contact_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET lock_timeout = '15s' AS $$
DECLARE
  r record;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'complaint_contact_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  FOR r IN SELECT t.tenant_id, t.id, t.branch_id, c.by_staff_id, c.created_at, coalesce(p_today, public.safety_today(t.tenant_id, t.branch_id)) - c.next_on AS late
             FROM public.complaint_tasks t
             JOIN public.tenants_registry g ON g.id = t.tenant_id AND g.lifecycle_state IN ('onboarding','live','suspended')
             CROSS JOIN LATERAL (SELECT x.next_on, x.by_staff_id, x.created_at FROM public.complaint_contacts x WHERE x.tenant_id = t.tenant_id AND x.task_id = t.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1) c
            WHERE t.tenant_id = p_tenant AND t.state <> 'resolved' AND c.next_on IS NOT NULL ORDER BY t.id LOOP
    CONTINUE WHEN r.late < 0;
    IF NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = r.tenant_id AND n.subject_id = r.id AND n.type = 'complaint_contact_due' AND n.created_at >= r.created_at) THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, branch_id, subject_kind, subject_id) VALUES (r.tenant_id, 'complaint_contact_due', r.by_staff_id, r.branch_id, 'complaint_task', r.id);
      v_n := v_n + 1;
    END IF;
    IF r.late > 0 AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = r.tenant_id AND n.subject_id = r.id AND n.type = 'complaint_contact_late' AND n.created_at >= r.created_at) THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
      SELECT r.tenant_id, 'complaint_contact_late', x, r.branch_id, 'complaint_task', r.id FROM unnest(ARRAY['manager','facility_head']) x;
      v_n := v_n + 2;
    END IF;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_contact_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_contact_scan_tenant(uuid, date) TO clinic_app;
