-- 0258_treatment_intervals_calls: b-clinic-5
-- P21 (rulebook 25, 116 to 124, 139): the minimum time between treatments and up to three moments to call or see the patient, confirmed by the responsible
-- doctor and empty until then; the follow-up calls that come from them; Jadwalkan Kontrol. New tables: service_interval_rules, treatment_interval_reasons,
-- followup_calls, followup_call_attempts, all without a grant or a policy: only the functions below read and write them. Replaced from its last body:
-- control_schedule (0095). Expand only; no row is rewritten, nothing is filled in.


-- ── 1. Minimum time and moments per service ────────────────────────────────────────────────────────────────────
-- One row per confirmation, never changed: the newest one whose start day has come counts. On the item, not on its version, so a new version or another
-- branch keeps it. An empty confirmation takes the rule back.
CREATE TABLE "service_interval_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"min_days" integer,
	"moments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text,
	"effective_from" date NOT NULL,
	"confirmed_by" uuid NOT NULL,
	"confirmed_as" text NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "service_interval_rules_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "service_interval_rules_check" CHECK (("service_interval_rules"."min_days" is null or "service_interval_rules"."min_days" between 1 and 730) and jsonb_typeof("service_interval_rules"."moments") = 'array' and jsonb_array_length("service_interval_rules"."moments") <= 3
      and "service_interval_rules"."confirmed_as" = 'facility_head' and ("service_interval_rules"."source" is null or length(btrim("service_interval_rules"."source")) between 3 and 300)
      and ("service_interval_rules"."source" is not null or ("service_interval_rules"."min_days" is null and "service_interval_rules"."moments" = '[]'::jsonb)))
);--> statement-breakpoint
ALTER TABLE "service_interval_rules" ADD CONSTRAINT "service_interval_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_interval_rules" ADD CONSTRAINT "service_interval_rules_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."catalog_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_interval_rules" ADD CONSTRAINT "service_interval_rules_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.service_interval_rules', 'tenant-shared', 'treatment', '{}', 'interval_rule_set (src/modules/treatment/intervals.ts)', 'the whole clinic');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.service_interval_rules', 'never');--> statement-breakpoint
ALTER TABLE public.service_interval_rules ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER service_interval_rules_guard BEFORE INSERT OR UPDATE OR DELETE ON public.service_interval_rules FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.service_interval_rules ENABLE ALWAYS TRIGGER service_interval_rules_guard;--> statement-breakpoint
CREATE TRIGGER service_interval_rules_no_truncate BEFORE TRUNCATE ON public.service_interval_rules FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.service_interval_rules ENABLE ALWAYS TRIGGER service_interval_rules_no_truncate;--> statement-breakpoint
CREATE INDEX "service_interval_rules_item_idx" ON "service_interval_rules" USING btree ("tenant_id","item_id","effective_from");--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('interval_rule_changed', 'Jarak perawatan sebuah layanan ditetapkan', '{facility_head}', '{catalog_item}', false),
  ('followup_unreached', 'Pasien tidak terhubung setelah dua kali ditelepon', '{doctor}', '{followup_call}', false);--> statement-breakpoint
CREATE FUNCTION public.interval_rule_at(p_tenant uuid, p_item uuid, p_on date) RETURNS public.service_interval_rules
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.* FROM public.service_interval_rules r WHERE r.tenant_id = p_tenant AND r.item_id = p_item AND r.effective_from <= p_on
   ORDER BY r.effective_from DESC, r.confirmed_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_rule_at(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.interval_rule_json(r public.service_interval_rules) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', r.id, 'min_days', r.min_days, 'moments', r.moments, 'source', r.source, 'effective_from', r.effective_from, 'confirmed_at', r.confirmed_at,
    'confirmed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.confirmed_by))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_rule_json(public.service_interval_rules) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.interval_rule_get(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','facility_head','manager','doctor','nurse','therapist','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the service' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item AND i.kind = 'service') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  RETURN jsonb_build_object('today', v_today,
    'now', (SELECT public.interval_rule_json(r) FROM public.interval_rule_at(a.tenant_id, p_item, v_today) r WHERE r.id IS NOT NULL),
    'rows', coalesce((SELECT jsonb_agg(public.interval_rule_json(r) ORDER BY r.confirmed_at DESC, r.id DESC) FROM public.service_interval_rules r WHERE r.tenant_id = a.tenant_id AND r.item_id = p_item), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_rule_get(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.interval_rule_get(uuid) TO clinic_app;--> statement-breakpoint

-- The minimum days in force today per service, for the package form: (sessions - 1) x days must fit in the validity.
CREATE FUNCTION public.interval_days_now() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the service' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_object_agg(x.item_id, r.min_days)
    FROM (SELECT DISTINCT s.item_id FROM public.service_interval_rules s WHERE s.tenant_id = a.tenant_id) x
    CROSS JOIN LATERAL public.interval_rule_at(a.tenant_id, x.item_id, public.safety_today(a.tenant_id, a.branch_id)) r WHERE r.min_days IS NOT NULL), '{}'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_days_now() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.interval_days_now() TO clinic_app;--> statement-breakpoint

-- The responsible doctor confirms the numbers of a service, for the whole clinic: name, day and source are kept, the responsible doctors of the other
-- branches are told. `seen` is the newest row the screen showed.
CREATE FUNCTION public.interval_rule_set(p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_today date;
  v_from date;
  v_days integer;
  v_moments jsonb;
  v_source text;
  v_id uuid;
BEGIN
  IF a.role <> 'facility_head' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the responsible doctor confirms this' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item AND i.kind = 'service') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'min_days' - 'moments' - 'source' - 'effective_from' - 'seen' <> '{}'::jsonb
     OR jsonb_typeof(coalesce(p -> 'min_days', 'null'::jsonb)) NOT IN ('number','null') OR jsonb_typeof(coalesce(p -> 'moments', '[]'::jsonb)) <> 'array' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: interval' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'min_days', '1') !~ '^\d{1,3}$' OR coalesce((p ->> 'min_days')::integer, 1) NOT BETWEEN 1 AND 730 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: min_days' USING ERRCODE = '22023';
  END IF;
  v_days := (p ->> 'min_days')::integer;
  IF jsonb_array_length(coalesce(p -> 'moments', '[]'::jsonb)) > 3 OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p -> 'moments', '[]'::jsonb)) m
       WHERE jsonb_typeof(m) <> 'object' OR m - 'day' - 'by' <> '{}'::jsonb OR jsonb_typeof(m -> 'day') IS DISTINCT FROM 'number' OR (m ->> 'day') !~ '^\d{1,3}$'
          OR coalesce(m ->> 'by', '') NOT IN ('telepon','kontrol')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: moments' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('day', x.d, 'by', x.b) ORDER BY x.d, x.b), '[]'::jsonb) INTO v_moments
    FROM (SELECT DISTINCT (m ->> 'day')::integer AS d, m ->> 'by' AS b FROM jsonb_array_elements(coalesce(p -> 'moments', '[]'::jsonb)) m) x;
  IF jsonb_array_length(v_moments) <> jsonb_array_length(coalesce(p -> 'moments', '[]'::jsonb)) OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_moments) m WHERE (m ->> 'day')::integer NOT BETWEEN 1 AND 365) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: moments' USING ERRCODE = '22023';
  END IF;
  v_source := public.safety_text(p, 'source', 3, 300, v_days IS NOT NULL OR v_moments <> '[]'::jsonb);
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  v_from := public.safety_date(p, 'effective_from');
  IF v_from < v_today OR v_from > v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: effective_from' USING ERRCODE = '22023';
  END IF;
  IF (SELECT r.id::text FROM public.service_interval_rules r WHERE r.tenant_id = a.tenant_id AND r.item_id = p_item ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1) IS DISTINCT FROM p ->> 'seen' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: interval_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.service_interval_rules (tenant_id, item_id, min_days, moments, source, effective_from, confirmed_by, confirmed_as)
  VALUES (a.tenant_id, p_item, v_days, v_moments, v_source, v_from, a.staff_id, a.role) RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'interval_rule_changed', 'facility_head', b.id, 'catalog_item', p_item, a.staff_id FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> a.branch_id;
  PERFORM public.audit_append('settings_change', 'catalog_item', p_item, 'success', 'service_interval_confirmed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_rule_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.interval_rule_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- ── 2. Too early? ──────────────────────────────────────────────────────────────────────────────────────────────────
-- The last time this patient had this service, at any branch and in any version; `p_not` leaves out the treatment being started. What the clinic itself broke
-- off does not count.
CREATE FUNCTION public.interval_last_on(p_tenant uuid, p_patient uuid, p_item uuid, p_not uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT max((e.finished_at AT TIME ZONE b.timezone)::date)
    FROM public.visits v
    JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND e.id IS DISTINCT FROM p_not
    JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id AND cv.item_id = p_item
    JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
   WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_last_on(uuid, uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Null without a confirmed number, without an earlier treatment, or when enough days have passed: nothing to say.
CREATE FUNCTION public.interval_early(p_tenant uuid, p_patient uuid, p_item uuid, p_on date, p_not uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('days', p_on - l.d, 'min_days', r.min_days, 'last_on', l.d, 'from', l.d + r.min_days, 'rule_id', r.id)
    FROM public.interval_rule_at(p_tenant, p_item, p_on) r, (SELECT public.interval_last_on(p_tenant, p_patient, p_item, p_not) AS d) l
   WHERE r.min_days IS NOT NULL AND l.d IS NOT NULL AND p_on >= l.d AND p_on < l.d + r.min_days
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_early(uuid, uuid, uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint

-- For who books: how many days ago and from which day it is advised, nothing else. A warning, never a refusal.
CREATE FUNCTION public.interval_booking_check(p_patient uuid, p_version uuid, p_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_item uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager','fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  SELECT cv.item_id INTO v_item FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.id = p_version;
  IF v_item IS NULL OR p_on IS NULL OR NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient or service not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN (SELECT jsonb_build_object('days', x.j -> 'days', 'from', x.j -> 'from') FROM (SELECT public.interval_early(a.tenant_id, p_patient, v_item, p_on, NULL) AS j) x WHERE x.j IS NOT NULL);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_booking_check(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.interval_booking_check(uuid, uuid, date) TO clinic_app;--> statement-breakpoint
CREATE TABLE "treatment_interval_reasons" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"execution_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"last_on" date NOT NULL,
	"days" integer NOT NULL,
	"reason" text NOT NULL,
	"written_by" uuid NOT NULL,
	"written_as" text NOT NULL,
	"written_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "treatment_interval_reasons_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "treatment_interval_reasons_execution_key" UNIQUE("tenant_id","execution_id"),
	CONSTRAINT "treatment_interval_reasons_check" CHECK ("treatment_interval_reasons"."days" >= 0 and length(btrim("treatment_interval_reasons"."reason")) between 3 and 500 and "treatment_interval_reasons"."written_as" in ('doctor','nurse','therapist'))
);--> statement-breakpoint
ALTER TABLE "treatment_interval_reasons" ADD CONSTRAINT "treatment_interval_reasons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_interval_reasons" ADD CONSTRAINT "treatment_interval_reasons_execution_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id","execution_id") REFERENCES "public"."treatment_executions"("tenant_id","branch_id","visit_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_interval_reasons" ADD CONSTRAINT "treatment_interval_reasons_rule_fk" FOREIGN KEY ("tenant_id","rule_id") REFERENCES "public"."service_interval_rules"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_interval_reasons" ADD CONSTRAINT "treatment_interval_reasons_written_by_fk" FOREIGN KEY ("tenant_id","written_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_interval_reasons', 'tenant-shared', 'treatment', '{}', 'treatment_interval_reason (src/modules/treatment/intervals.ts)', 'as the treatment');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_interval_reasons', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_interval_reasons_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_interval_reasons FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ENABLE ALWAYS TRIGGER treatment_interval_reasons_guard;--> statement-breakpoint
CREATE TRIGGER treatment_interval_reasons_no_truncate BEFORE TRUNCATE ON public.treatment_interval_reasons FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ENABLE ALWAYS TRIGGER treatment_interval_reasons_no_truncate;--> statement-breakpoint

-- For the room: per item of the active plan that is not started, whether it is early; the last wounding treatment of the skin; the reasons written at this visit.
CREATE FUNCTION public.interval_visit(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'early', coalesce((SELECT jsonb_object_agg(t.id, x.j - 'rule_id')
       FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
       JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       CROSS JOIN LATERAL (SELECT public.interval_early(v.tenant_id, v.patient_id, cv.item_id, v_today, NULL) AS j) x
      WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND x.j IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)), '{}'::jsonb),
    'skin', (SELECT jsonb_build_object('name', cv.name, 'on', (e.finished_at AT TIME ZONE b.timezone)::date)
       FROM public.visits w JOIN public.treatment_executions e ON e.tenant_id = w.tenant_id AND e.visit_id = w.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND w.id <> v.id
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
      WHERE w.tenant_id = v.tenant_id AND w.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
        AND cv.category IN ('peeling_chemical','laser_ablative','laser_non_ablative','microneedling') ORDER BY e.finished_at DESC, e.id LIMIT 1),
    'reasons', coalesce((SELECT jsonb_object_agg(e.plan_item_id, jsonb_build_object('reason', r.reason, 'days', r.days, 'last_on', r.last_on,
         'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.written_by)))
       FROM public.treatment_interval_reasons r JOIN public.treatment_executions e ON e.tenant_id = r.tenant_id AND e.id = r.execution_id WHERE r.tenant_id = v.tenant_id AND r.visit_id = v.id), '{}'::jsonb),
    'controls', coalesce((SELECT jsonb_object_agg(e.plan_item_id, m.days) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
       CROSS JOIN LATERAL (SELECT jsonb_agg((e.finished_at AT TIME ZONE b.timezone)::date + (x ->> 'day')::integer ORDER BY (x ->> 'day')::integer) AS days
          FROM public.interval_rule_at(e.tenant_id, cv.item_id, (e.finished_at AT TIME ZONE b.timezone)::date) r, jsonb_array_elements(r.moments) x WHERE x ->> 'by' = 'kontrol') m
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND m.days IS NOT NULL), '{}'::jsonb),
    -- the finished filler treatments: each gets a card for the patient (rulebook 118)
    'filler', coalesce((SELECT jsonb_agg(e.plan_item_id ORDER BY e.finished_at, e.id) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND cv.category = 'filler'), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_visit(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.interval_visit(uuid) TO clinic_app;--> statement-breakpoint

-- Why a treatment goes on earlier than advised. Kept with the treatment; without a warning nothing is written. The start itself is never refused for it.
CREATE FUNCTION public.treatment_interval_reason(p_execution uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_item uuid;
  v_reason text := public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 500, true);
  j jsonb;
  v_id uuid;
BEGIN
  SELECT cv.item_id INTO v_item FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id;
  j := public.interval_early(e.tenant_id, (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id), v_item, public.safety_today(e.tenant_id, e.branch_id), e.id);
  IF j IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.treatment_interval_reasons (tenant_id, branch_id, visit_id, execution_id, rule_id, last_on, days, reason, written_by, written_as)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, (j ->> 'rule_id')::uuid, (j ->> 'last_on')::date, (j ->> 'days')::integer, v_reason, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', 'treatment_earlier_than_advised');
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reason_written' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_interval_reason(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_interval_reason(uuid, text) TO clinic_app;--> statement-breakpoint

-- ── 3. Follow-up calls ─────────────────────────────────────────────────────────────────────────────────────────────
-- One call per visit and day, from the confirmed 'telepon' moments when a treatment ends. `watched`: filler, threads or a wounding laser, where the doctor
-- decides about a patient who is not reached. Closed is final; every attempt is a row of its own.
CREATE FUNCTION public.followup_calls_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'follow-up calls are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.state <> 'open' OR TG_OP = 'UPDATE' AND (OLD.closed_at IS NOT NULL
     OR (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.first_due_on, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.first_due_on, OLD.created_at)
     OR OLD.watched AND NOT NEW.watched) THEN
    RAISE EXCEPTION 'a follow-up call keeps its visit and closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_calls_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TABLE "followup_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"first_due_on" date NOT NULL,
	"due_on" date NOT NULL,
	"watched" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "followup_calls_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "followup_calls_day_key" UNIQUE("tenant_id","visit_id","first_due_on"),
	CONSTRAINT "followup_calls_scope_key" UNIQUE("tenant_id","branch_id","id"),
	CONSTRAINT "followup_calls_check" CHECK ("followup_calls"."state" in ('open','waiting_doctor','done','unreached','stopped') and (("followup_calls"."state" in ('done','unreached','stopped')) = ("followup_calls"."closed_at" is not null)) and "followup_calls"."due_on" >= "followup_calls"."first_due_on")
);--> statement-breakpoint
ALTER TABLE "followup_calls" ADD CONSTRAINT "followup_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_calls" ADD CONSTRAINT "followup_calls_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.followup_calls', 'tenant-shared', 'treatment', '{}', 'followup_call_record, followup_call_decide (src/modules/treatment/calls.ts)', 'as the visit');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.followup_calls', 'never');--> statement-breakpoint
ALTER TABLE public.followup_calls ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER followup_calls_guard BEFORE INSERT OR UPDATE OR DELETE ON public.followup_calls FOR EACH ROW EXECUTE FUNCTION public.followup_calls_guard();--> statement-breakpoint
ALTER TABLE public.followup_calls ENABLE ALWAYS TRIGGER followup_calls_guard;--> statement-breakpoint
CREATE TRIGGER followup_calls_no_truncate BEFORE TRUNCATE ON public.followup_calls FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.followup_calls ENABLE ALWAYS TRIGGER followup_calls_no_truncate;--> statement-breakpoint
CREATE INDEX "followup_calls_open_idx" ON "followup_calls" USING btree ("tenant_id","branch_id","due_on") WHERE "closed_at" is null;--> statement-breakpoint
CREATE TABLE "followup_call_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"call_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"answers" jsonb,
	"note" text,
	"complaint_id" uuid,
	"made_by" uuid NOT NULL,
	"made_as" text NOT NULL,
	"made_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "followup_call_attempts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "followup_call_attempts_check" CHECK ("followup_call_attempts"."kind" in ('reached','missed','message_sent','call_again','stopped') and (("followup_call_attempts"."kind" = 'reached') = ("followup_call_attempts"."answers" is not null)) and ("followup_call_attempts"."complaint_id" is null or "followup_call_attempts"."kind" = 'reached')
      and ("followup_call_attempts"."note" is null or length(btrim("followup_call_attempts"."note")) between 3 and 500) and ("followup_call_attempts"."kind" <> 'stopped' or "followup_call_attempts"."note" is not null)
      and "followup_call_attempts"."made_as" in ('nurse','doctor','facility_head','fo_cashier') and ("followup_call_attempts"."kind" not in ('call_again','stopped') or "followup_call_attempts"."made_as" in ('doctor','facility_head')))
);--> statement-breakpoint
ALTER TABLE "followup_call_attempts" ADD CONSTRAINT "followup_call_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_call_attempts" ADD CONSTRAINT "followup_call_attempts_call_fk" FOREIGN KEY ("tenant_id","branch_id","call_id") REFERENCES "public"."followup_calls"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_call_attempts" ADD CONSTRAINT "followup_call_attempts_complaint_fk" FOREIGN KEY ("tenant_id","complaint_id") REFERENCES "public"."complaint_tasks"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_call_attempts" ADD CONSTRAINT "followup_call_attempts_made_by_fk" FOREIGN KEY ("tenant_id","made_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.followup_call_attempts', 'tenant-shared', 'treatment', '{}', 'followup_call_record, followup_call_decide (src/modules/treatment/calls.ts)', 'as the call');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.followup_call_attempts', 'never');--> statement-breakpoint
ALTER TABLE public.followup_call_attempts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER followup_call_attempts_guard BEFORE INSERT OR UPDATE OR DELETE ON public.followup_call_attempts FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.followup_call_attempts ENABLE ALWAYS TRIGGER followup_call_attempts_guard;--> statement-breakpoint
CREATE TRIGGER followup_call_attempts_no_truncate BEFORE TRUNCATE ON public.followup_call_attempts FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.followup_call_attempts ENABLE ALWAYS TRIGGER followup_call_attempts_no_truncate;--> statement-breakpoint
CREATE INDEX "followup_call_attempts_call_idx" ON "followup_call_attempts" USING btree ("tenant_id","call_id","made_at");--> statement-breakpoint

-- A failure here never stops the end of a treatment: it is written as an event, as the recall does (0202).
CREATE FUNCTION public.treatment_executions_followup_calls() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_item uuid;
  v_category text;
  v_day date;
  v_state text;
BEGIN
  IF OLD.state IS DISTINCT FROM 'finished' AND NEW.state = 'finished' AND NEW.outcome <> 'clinic_stop' THEN
    BEGIN
      SELECT cv.item_id, cv.category INTO v_item, v_category FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.plan_item_id;
      v_day := (NEW.finished_at AT TIME ZONE (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.branch_id))::date;
      INSERT INTO public.followup_calls (tenant_id, branch_id, visit_id, first_due_on, due_on, watched)
      SELECT NEW.tenant_id, NEW.branch_id, NEW.visit_id, v_day + (m ->> 'day')::integer, v_day + (m ->> 'day')::integer, coalesce(v_category IN ('filler','threads','laser_ablative'), false)
        FROM public.interval_rule_at(NEW.tenant_id, v_item, v_day) r, jsonb_array_elements(r.moments) m WHERE m ->> 'by' = 'telepon'
      ON CONFLICT (tenant_id, visit_id, first_due_on) DO UPDATE SET watched = true WHERE excluded.watched AND NOT followup_calls.watched AND followup_calls.closed_at IS NULL;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      BEGIN
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
        VALUES (NEW.tenant_id, NEW.branch_id, 'FollowUpCallFailed', 'treatment_execution', NEW.id, jsonb_build_object('execution_id', NEW.id, 'error', 'sqlstate_' || lower(v_state)));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'follow-up call failed for execution % (sqlstate %), and its failure event too', NEW.id, v_state;
      END;
    END;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_executions_followup_calls() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER treatment_executions_followup_calls AFTER UPDATE ON public.treatment_executions FOR EACH ROW EXECUTE FUNCTION public.treatment_executions_followup_calls();--> statement-breakpoint

-- The questions of the call and how urgent a "ya" is (rulebook 113, 139). PROVISIONAL: the responsible doctor confirms the questions and the levels.
-- src/modules/treatment/call-questions.ts holds the same list for the form; tests keep the two equal.
CREATE FUNCTION public.followup_call_questions() RETURNS TABLE (n integer, code text, triage text, label text)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  VALUES (1, 'napas', 'merah', 'Sulit bernapas, menelan atau berbicara, atau wajah atau lidah bengkak'),
         (2, 'sadar', 'merah', 'Pingsan, kejang, bingung, lemah satu sisi, atau sakit kepala hebat mendadak'),
         (3, 'pandangan', 'merah', 'Pandangan terganggu (kabur, gelap atau hilang)'),
         (4, 'baal', 'merah', 'Baal atau kulit pucat, kebiruan, menghitam, atau nyeri yang makin hebat'),
         (5, 'demam', 'merah', 'Demam dengan kemerahan yang cepat meluas'),
         (6, 'luka', 'kuning', 'Lepuh, nanah, atau nyeri dan bengkak yang memburuk'),
         (7, 'lain', 'hijau', 'Keluhan lain atau pertanyaan untuk dokter')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_questions() FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.followup_call_actor(p_roles text[], OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role <> ALL (p_roles) OR branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use the follow-up calls' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('existing_appointment') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot serve visits now' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_actor(text[]) FROM PUBLIC;--> statement-breakpoint

-- Missed calls since the call was planned or a doctor asked to call again.
CREATE FUNCTION public.followup_call_missed(p_tenant uuid, p_call uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT count(*)::integer FROM public.followup_call_attempts x WHERE x.tenant_id = p_tenant AND x.call_id = p_call AND x.kind = 'missed'
     AND x.made_at > coalesce((SELECT max(y.made_at) FROM public.followup_call_attempts y WHERE y.tenant_id = p_tenant AND y.call_id = p_call AND y.kind = 'call_again'), '-infinity')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_missed(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Views: due (today and late, the message still to send, waiting for the doctor), next (the coming 14 days), closed (the last 30 days). The front office sees
-- name, number and the day; the treatment, the answers and why a doctor decides are for the clinical roles.
CREATE FUNCTION public.followup_call_list(p_view text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.followup_call_actor(ARRAY['nurse','doctor','facility_head','fo_cashier']);
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_clinical boolean := a.role <> 'fo_cashier';
BEGIN
  IF p_view IS NULL OR p_view NOT IN ('due','next','closed') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: view' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('today', v_today, 'role', a.role, 'calls', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn,
             'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.kind = 'phone' AND cp.is_primary LIMIT 1),
             'treated_on', (v.checked_in_at AT TIME ZONE b.timezone)::date, 'due_on', c.due_on, 'state', c.state, 'missed', m.n, 'message_sent', s.sent, 'closed_at', c.closed_at,
             'last_at', l.made_at, 'last_by', l.by_name, 'complaint_id', l.complaint_id)
             || CASE WHEN v_clinical THEN jsonb_build_object('visit_id', v.id, 'watched', c.watched, 'answers', l.answers, 'note', l.note,
                  'treatments', (SELECT string_agg(DISTINCT cv.name, ', ') FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
                                   JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop'),
                  'doctor', (SELECT st.display_name FROM public.examinations x JOIN public.staff st ON st.tenant_id = x.tenant_id AND st.id = x.author_id WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id))
                ELSE '{}'::jsonb END ORDER BY CASE WHEN p_view = 'closed' THEN NULL ELSE c.due_on END, c.closed_at DESC, p.full_name, c.id)
      FROM public.followup_calls c
      JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id
      JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
      JOIN public.patients p ON p.tenant_id = c.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      CROSS JOIN LATERAL (SELECT public.followup_call_missed(c.tenant_id, c.id) AS n) m
      CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id AND x.kind = 'message_sent') AS sent) s
      LEFT JOIN LATERAL (SELECT x.made_at, x.answers, x.note, x.complaint_id, (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.made_by) AS by_name
                           FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id ORDER BY x.made_at DESC, x.id DESC LIMIT 1) l ON true
     WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
       AND CASE p_view WHEN 'closed' THEN c.closed_at > clock_timestamp() - interval '30 days'
             WHEN 'due' THEN c.closed_at IS NULL AND (c.due_on <= v_today OR c.state = 'waiting_doctor' OR m.n >= 2 AND NOT s.sent)
             ELSE c.closed_at IS NULL AND c.due_on > v_today AND c.due_on <= v_today + 14 AND c.state = 'open' AND NOT (m.n >= 2 AND NOT s.sent) END), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_list(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.followup_call_list(text) TO clinic_app;--> statement-breakpoint

-- What a call gave. reached: every question answered; any "ya" goes to the clinical team as a complaint with the most urgent level among them. missed: after the
-- second one the call stays one more day; a watched patient then waits for the doctor, the others close at the next miss. message_sent: the neutral message was
-- sent by hand (nothing is sent from here).
CREATE FUNCTION public.followup_call_record(p_call uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.followup_call_actor(ARRAY['nurse','doctor','facility_head','fo_cashier']);
  c public.followup_calls;
  v_kind text := p ->> 'result';
  v_note text;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_missed integer;
  v_level text;
  v_yes text;
  v_task uuid;
  v_state text;
BEGIN
  SELECT * INTO c FROM public.followup_calls x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_call FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: call not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'answers' - 'note' <> '{}'::jsonb OR coalesce(v_kind, '') NOT IN ('reached','missed','message_sent')
     OR (v_kind = 'reached') <> (p ? 'answers') OR v_kind <> 'reached' AND p ? 'note' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: call' USING ERRCODE = '22023';
  END IF;
  v_note := public.safety_text(p, 'note', 3, 500, false);
  IF c.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_closed' USING ERRCODE = '55000';
  END IF;
  v_missed := public.followup_call_missed(c.tenant_id, c.id);
  v_state := c.state;
  IF v_kind = 'reached' THEN
    -- a patient who calls back is recorded at once, also while the extra day or the doctor is waited for; not before the planned day
    IF c.first_due_on > v_today THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    END IF;
    IF jsonb_typeof(p -> 'answers') <> 'object' OR EXISTS (SELECT 1 FROM public.followup_call_questions() q WHERE jsonb_typeof(p -> 'answers' -> q.code) IS DISTINCT FROM 'boolean')
       OR (SELECT count(*) FROM jsonb_object_keys(p -> 'answers')) <> (SELECT count(*) FROM public.followup_call_questions()) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: answers' USING ERRCODE = '22023';
    END IF;
    SELECT string_agg(q.label, '; ' ORDER BY q.n), (array_agg(q.triage ORDER BY array_position(ARRAY['merah','kuning','hijau'], q.triage)))[1] INTO v_yes, v_level
      FROM public.followup_call_questions() q WHERE (p -> 'answers' ->> q.code)::boolean;
    IF v_yes IS NOT NULL THEN
      v_task := public.complaint_flag_do(a, (SELECT public.patient_canonical(v.tenant_id, v.patient_id) FROM public.visits v WHERE v.tenant_id = c.tenant_id AND v.id = c.visit_id), c.branch_id, c.visit_id, NULL,
        'followup_call', jsonb_build_object('kind', 'klinis', 'triage', v_level, 'summary', 'Telepon tindak lanjut, pasien menjawab ya: ' || v_yes || coalesce('. Catatan: ' || v_note, '')));
    END IF;
    v_state := 'done';
  ELSIF v_kind = 'missed' THEN
    IF c.state <> 'open' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: waits_for_doctor' USING ERRCODE = '55000';
    ELSIF c.due_on > v_today THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    END IF;
    v_state := CASE WHEN v_missed + 1 < 2 THEN 'open' WHEN c.watched THEN 'waiting_doctor' WHEN v_missed + 1 = 2 THEN 'open' ELSE 'unreached' END;
  ELSE
    IF v_missed < 2 AND c.state <> 'waiting_doctor' THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: call_first' USING ERRCODE = '55000';
    ELSIF EXISTS (SELECT 1 FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id AND x.kind = 'message_sent') THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: message_sent' USING ERRCODE = '55000';
    END IF;
  END IF;
  INSERT INTO public.followup_call_attempts (tenant_id, branch_id, call_id, kind, answers, note, complaint_id, made_by, made_as)
  VALUES (c.tenant_id, c.branch_id, c.id, v_kind, p -> 'answers', v_note, v_task, a.staff_id, a.role);
  UPDATE public.followup_calls SET state = v_state, closed_at = CASE WHEN v_state IN ('done','unreached') THEN clock_timestamp() END,
         due_on = CASE WHEN v_kind = 'missed' AND v_missed + 1 = 2 THEN v_today + 1 ELSE c.due_on END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  IF v_state = 'waiting_doctor' AND c.state = 'open' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    VALUES (c.tenant_id, 'followup_unreached', 'doctor', c.branch_id, 'followup_call', c.id, a.staff_id);
  END IF;
  PERFORM public.audit_append('settings_change', 'followup_call', c.id, 'success', 'followup_call_' || v_kind);
  RETURN jsonb_build_object('state', v_state, 'missed', v_missed + CASE WHEN v_kind = 'missed' THEN 1 ELSE 0 END, 'complaint_id', v_task);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_record(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.followup_call_record(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- A doctor decides about a watched patient who was not reached: call again on a day, or stop with a note.
CREATE FUNCTION public.followup_call_decide(p_call uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.followup_call_actor(ARRAY['doctor','facility_head']);
  c public.followup_calls;
  v_kind text := p ->> 'decision';
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_note text;
  v_on date;
BEGIN
  SELECT * INTO c FROM public.followup_calls x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_call FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: call not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'decision' - 'on' - 'note' <> '{}'::jsonb OR coalesce(v_kind, '') NOT IN ('call_again','stopped') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: decision' USING ERRCODE = '22023';
  END IF;
  v_note := public.safety_text(p, 'note', 3, 500, v_kind = 'stopped');
  IF c.state <> 'waiting_doctor' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: decided' USING ERRCODE = '55000';
  END IF;
  IF v_kind = 'call_again' THEN
    v_on := public.safety_date(p, 'on');
    IF v_on < v_today OR v_on > v_today + 14 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: on' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.followup_call_attempts (tenant_id, branch_id, call_id, kind, note, made_by, made_as) VALUES (c.tenant_id, c.branch_id, c.id, v_kind, v_note, a.staff_id, a.role);
  UPDATE public.followup_calls SET state = CASE v_kind WHEN 'call_again' THEN 'open' ELSE 'stopped' END, due_on = coalesce(v_on, c.due_on), closed_at = CASE v_kind WHEN 'stopped' THEN clock_timestamp() END
   WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'followup_call', c.id, 'success', 'followup_call_' || v_kind);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_decide(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.followup_call_decide(uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- ── 4. Free controls ───────────────────────────────────────────────────────────────────────────────────────────────
-- Rulebook 25: at least as many free controls as confirmed 'kontrol' moments, until the last moment, by the numbers in force on the day of the bill: an earlier bill
-- keeps its own rule. Moments count from the first treatment after the bill (from the bill while there is none).
CREATE FUNCTION public.control_terms(p_tenant uuid, p_line uuid, OUT allowed integer, OUT until date, OUT moments date[])
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  cv public.catalog_versions;
  v_tz text;
  v_bought date;
  v_first date;
  v_days integer[];
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  SELECT * INTO cv FROM public.catalog_versions x WHERE x.tenant_id = p_tenant AND x.id = l.catalog_version_id;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = i.branch_id;
  v_bought := (i.issued_at AT TIME ZONE v_tz)::date;
  SELECT coalesce(array_agg((m ->> 'day')::integer ORDER BY (m ->> 'day')::integer), '{}') INTO v_days
    FROM public.interval_rule_at(p_tenant, cv.item_id, v_bought) r, jsonb_array_elements(r.moments) m WHERE m ->> 'by' = 'kontrol';
  allowed := greatest(coalesce(cv.control_count, 0), cardinality(v_days));
  moments := '{}';
  IF allowed = 0 THEN
    RETURN;
  END IF;
  until := v_bought + coalesce(cv.control_validity_days, 0);
  IF cardinality(v_days) > 0 THEN
    SELECT min((e.finished_at AT TIME ZONE v_tz)::date) INTO v_first
      FROM public.visits v JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.counted
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions x ON x.tenant_id = t.tenant_id AND x.id = t.catalog_version_id AND x.item_id = cv.item_id
     WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id))) AND (e.finished_at AT TIME ZONE v_tz)::date >= v_bought;
    SELECT array_agg(coalesce(v_first, v_bought) + d ORDER BY d) INTO moments FROM unnest(v_days) d;
    until := greatest(until, coalesce(v_first, v_bought) + v_days[cardinality(v_days)]);
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_terms(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.control_schedule(p_key text, p_line uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  v_branch uuid;
  l public.invoice_lines;
  i public.invoices;
  t record;
  b public.branches;
  c public.consultation_controls;
  v_at timestamptz := clock_timestamp();
  v_date date;
  v_today date;
  v_days integer;
  v_seq integer;
  v_id uuid;
BEGIN
  -- tenant_actor_lock already requires an active branch of manager, FO/cashier and doctor; the owner acts tenant-wide.
  IF a.role NOT IN ('owner','manager','fo_cashier','doctor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not schedule a control' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  v_branch := CASE WHEN a.role = 'owner' THEN NULL ELSE a.branch_id END;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'control_date' <> '{}'::jsonb OR coalesce(p ->> 'control_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
     OR p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: control' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_date := (p ->> 'control_date')::date;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: control_date' USING ERRCODE = '22023';
  END;
  SELECT * INTO c FROM public.consultation_controls x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    IF c.invoice_line_id <> p_line OR c.control_date <> v_date THEN
      RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a control with this key exists' USING ERRCODE = '23505';
    END IF;
    RETURN jsonb_build_object('control_id', c.id, 'control_date', c.control_date, 'valid_until', c.valid_until);
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id;
  IF l.id IS NULL OR v_branch IS NOT NULL AND i.branch_id <> v_branch THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: line not found' USING ERRCODE = 'P0002';
  END IF;
  IF i.visit_id IS NOT NULL THEN
    PERFORM 1 FROM public.visits x WHERE x.tenant_id = i.tenant_id AND x.id = i.visit_id FOR UPDATE;
  END IF;
  SELECT x.* INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = l.invoice_id FOR UPDATE;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = a.tenant_id AND x.id = p_line FOR UPDATE;
  IF i.state <> 'issued' OR i.patient_id IS NULL OR i.consultation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_not_eligible' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO t FROM public.control_terms(l.tenant_id, l.id); -- 0258: the service's own number, or more by the confirmed moments
  IF t.allowed = 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: no_control' USING ERRCODE = '55000';
  END IF;
  IF public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: line_refunded' USING ERRCODE = '55000';
  END IF;
  SELECT count(*) + 1 INTO v_seq FROM public.consultation_controls x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id;
  IF (SELECT count(*) FROM public.consultation_controls x WHERE x.tenant_id = l.tenant_id AND x.invoice_line_id = l.id AND x.state <> 'cancelled') >= t.allowed OR v_seq > 20 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: controls_used' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = i.tenant_id AND x.id = i.branch_id;
  v_today := (v_at AT TIME ZONE b.timezone)::date;
  IF v_date < v_today OR v_date > t.until THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: control_date' USING ERRCODE = '22023';
  END IF;
  v_days := coalesce((public.setting_value_at('SET-7', NULL, v_at) ->> 'hari')::integer, 7);
  v_id := public.uuid_generate_v7();
  INSERT INTO public.consultation_controls (id, tenant_id, branch_id, patient_id, invoice_line_id, seq, control_date, valid_until, scheduled_by, scheduled_as, scheduled_at, command_key)
  VALUES (v_id, l.tenant_id, i.branch_id, public.patient_canonical(i.tenant_id, i.patient_id), l.id, v_seq, v_date, v_date + v_days, a.staff_id, a.role, v_at, p_key);
  PERFORM public.audit_append('settings_change', 'consultation_control', v_id, 'success', 'control_scheduled');
  RETURN jsonb_build_object('control_id', v_id, 'control_date', v_date, 'valid_until', v_date + v_days);
END
$$;--> statement-breakpoint
ALTER TABLE public.consultation_controls DROP CONSTRAINT "consultation_controls_check";--> statement-breakpoint
ALTER TABLE public.consultation_controls ADD CONSTRAINT "consultation_controls_check" CHECK ("consultation_controls"."state" in ('scheduled','used','cancelled') and "consultation_controls"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$'
      and "consultation_controls"."seq" between 1 and 20
      and "consultation_controls"."valid_until" >= "consultation_controls"."control_date"
      and (("consultation_controls"."state" = 'used') = ("consultation_controls"."used_visit_id" is not null)) and (("consultation_controls"."state" = 'used') = ("consultation_controls"."used_at" is not null))
      and (("consultation_controls"."state" = 'cancelled') = ("consultation_controls"."cancel_code" is not null))
      and ("consultation_controls"."cancel_code" is null or "consultation_controls"."cancel_code" in ('source_refunded','moved'))
      and "consultation_controls"."scheduled_as" in ('owner','manager','fo_cashier','doctor'));--> statement-breakpoint

-- Another day for a planned free control: the old one ends as moved, the new one gets its own 7 days (SET-7) from the new day.
CREATE FUNCTION public.control_move(p_key text, p_control uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  c public.consultation_controls;
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier','doctor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not schedule a control' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.consultation_controls x WHERE x.tenant_id = a.tenant_id AND x.id = p_control FOR UPDATE;
  IF NOT FOUND OR a.role <> 'owner' AND c.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: control not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.consultation_controls x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key) THEN
    RETURN public.control_schedule(p_key, c.invoice_line_id, p);
  END IF;
  IF c.state <> 'scheduled' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: control_not_open' USING ERRCODE = '55000';
  ELSIF c.valid_until < public.safety_today(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: control_expired' USING ERRCODE = '55000';
  ELSIF p ->> 'control_date' = c.control_date::text THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_date' USING ERRCODE = '22023';
  END IF;
  UPDATE public.consultation_controls SET state = 'cancelled', cancel_code = 'moved' WHERE tenant_id = c.tenant_id AND id = c.id;
  PERFORM public.audit_append('settings_change', 'consultation_control', c.id, 'success', 'control_moved');
  RETURN public.control_schedule(p_key, c.invoice_line_id, p);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_move(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_move(text, uuid, jsonb) TO clinic_app;--> statement-breakpoint

-- The paid services of one patient that still give, or gave, a free control: for Jadwalkan Kontrol. No amount; the bill number not for the doctor.
CREATE FUNCTION public.control_lines(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.tenant_actor_lock();
  p public.patients;
BEGIN
  IF a.role NOT IN ('owner','manager','fo_cashier','doctor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not schedule a control' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO p FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = public.patient_canonical(a.tenant_id, p_patient);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('today', public.safety_today(a.tenant_id, a.branch_id), 'patient', jsonb_build_object('id', p.id, 'name', p.full_name, 'mrn', p.mrn),
    'days', coalesce((public.setting_value_at('SET-7', NULL, clock_timestamp()) ->> 'hari')::integer, 7),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_id', l.id, 'item', cv.name, 'bought_on', (i.issued_at AT TIME ZONE b.timezone)::date, 'branch_id', b.id, 'branch_name', b.name,
         'here', a.role = 'owner' OR b.id = a.branch_id, 'number', CASE WHEN a.role <> 'doctor' THEN i.number END, 'allowed', t.allowed, 'until', t.until, 'moments', to_jsonb(t.moments), 'controls', x.rows,
         'left', t.allowed - x.taken) ORDER BY i.issued_at DESC, l.id)
      FROM public.invoices i JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
      CROSS JOIN LATERAL public.control_terms(l.tenant_id, l.id) t
      CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE c.state <> 'cancelled')::integer AS taken, coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'control_date', c.control_date, 'valid_until', c.valid_until, 'state', c.state,
             'moved', c.cancel_code IS NOT DISTINCT FROM 'moved') ORDER BY c.seq), '[]'::jsonb) AS rows FROM public.consultation_controls c WHERE c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id) x
     WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (public.patient_cluster(a.tenant_id, p.id)) AND i.state = 'issued' AND NOT i.consultation
       AND i.issued_at > clock_timestamp() - interval '400 days' AND t.allowed > 0 AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_lines(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_lines(uuid) TO clinic_app;
