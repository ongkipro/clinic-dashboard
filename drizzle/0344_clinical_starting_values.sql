-- 0344_clinical_starting_values: q-clinical
-- "Angka Awal Klinis" (DECIDED-q-clinical.md C1, C2, C3, C7, C10, C11, C12, C13). The researched proposal is in the app (src/modules/treatment/starting-values.ts)
-- and is nothing until the responsible doctor of a branch, with a valid STR and SIP there, confirms it with name and date. The numbers stay one list for the
-- clinic; they work in a branch only after THAT branch confirmed them or took them over. Rows written before this migration keep working at every branch.
-- New tables, insert only, no grant, no policy: treatment_pair_rules (days between two different treatments), filler_rescue_answers (what happens when filler
-- blocks a vessel), clinical_values_adopted (a branch took the list over).
-- Replaced from their last bodies: interval_rule_set, interval_rule_get, interval_booking_check, treatment_executions_followup_calls, followup_call_list (0258);
-- interval_visit, treatment_interval_reason, control_terms, followup_call_record (0268); treatment_room_notes (0238); safety_kit_state (0317).
-- interval_rule_at (0300) and interval_early (0258) stay as they are: the clinic's list, and the previous image. Expand only. REVIEW_REQUIRED (R3, clinical, access).
ALTER TABLE public.service_interval_rules ADD COLUMN "sort" text;--> statement-breakpoint
ALTER TABLE public.service_interval_rules ADD COLUMN "branch_id" uuid;--> statement-breakpoint
-- every row so far works at every branch; from now on a row works where it was confirmed
ALTER TABLE public.service_interval_rules ADD COLUMN "everywhere" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE public.service_interval_rules ALTER COLUMN "everywhere" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE public.service_interval_rules ADD CONSTRAINT "service_interval_rules_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.service_interval_rules ADD CONSTRAINT "service_interval_rules_sort_check" CHECK ("sort" IS NULL OR "sort" IN ('facial','body','peel_light','peel_medium','microneedling','laser_toning','ipl_face','hair_face','hair_body','laser_other','laser_ablative','rf','hifu','toxin','filler','skin_booster','injection_other','infusion','threads'));--> statement-breakpoint

CREATE TABLE "treatment_pair_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"pairs" jsonb NOT NULL,
	"source" text NOT NULL,
	"effective_from" date NOT NULL,
	"confirmed_by" uuid NOT NULL,
	"confirmed_as" text NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "treatment_pair_rules_check" CHECK (jsonb_typeof("treatment_pair_rules"."pairs") = 'object' and "treatment_pair_rules"."confirmed_as" = 'facility_head' and length(btrim("treatment_pair_rules"."source")) between 3 and 2000),
	CONSTRAINT "treatment_pair_rules_tenant_id_id_key" UNIQUE("tenant_id","id")
);--> statement-breakpoint
ALTER TABLE "treatment_pair_rules" ADD CONSTRAINT "treatment_pair_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_pair_rules" ADD CONSTRAINT "treatment_pair_rules_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "treatment_pair_rules" ADD CONSTRAINT "treatment_pair_rules_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.treatment_pair_rules', 'tenant-shared', 'treatment', '{}', 'clinical_values_adopt (src/modules/treatment/starting-values.ts)', 'the clinic; in force where confirmed or taken over');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.treatment_pair_rules', 'never');--> statement-breakpoint
ALTER TABLE public.treatment_pair_rules ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER treatment_pair_rules_guard BEFORE INSERT OR UPDATE OR DELETE ON public.treatment_pair_rules FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.treatment_pair_rules ENABLE ALWAYS TRIGGER treatment_pair_rules_guard;--> statement-breakpoint
CREATE TRIGGER treatment_pair_rules_no_truncate BEFORE TRUNCATE ON public.treatment_pair_rules FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.treatment_pair_rules ENABLE ALWAYS TRIGGER treatment_pair_rules_no_truncate;--> statement-breakpoint
CREATE INDEX "treatment_pair_rules_branch_idx" ON "treatment_pair_rules" USING btree ("tenant_id","branch_id","confirmed_at");--> statement-breakpoint
CREATE TABLE "filler_rescue_answers" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"product" text,
	"license_no" text,
	"hospital" text,
	"phone" text,
	"minutes" smallint,
	"asked_on" date,
	"contact" text,
	"confirmed_by" uuid NOT NULL,
	"confirmed_as" text NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "filler_rescue_answers_check" CHECK ("filler_rescue_answers"."confirmed_as" = 'facility_head' and case "filler_rescue_answers"."kind"
      when 'own' then num_nonnulls("filler_rescue_answers"."product", "filler_rescue_answers"."license_no") = 2 and "filler_rescue_answers"."license_no" !~* '^\s*N[A-E][ .-]*\d' and num_nonnulls("filler_rescue_answers"."hospital", "filler_rescue_answers"."phone", "filler_rescue_answers"."minutes", "filler_rescue_answers"."asked_on", "filler_rescue_answers"."contact") = 0
      when 'hospital' then num_nonnulls("filler_rescue_answers"."hospital", "filler_rescue_answers"."phone", "filler_rescue_answers"."minutes", "filler_rescue_answers"."asked_on", "filler_rescue_answers"."contact") = 5 and "filler_rescue_answers"."minutes" between 1 and 600 and num_nonnulls("filler_rescue_answers"."product", "filler_rescue_answers"."license_no") = 0
      when 'not_offered' then num_nonnulls("filler_rescue_answers"."product", "filler_rescue_answers"."license_no", "filler_rescue_answers"."hospital", "filler_rescue_answers"."phone", "filler_rescue_answers"."minutes", "filler_rescue_answers"."asked_on", "filler_rescue_answers"."contact") = 0 else false end),
	CONSTRAINT "filler_rescue_answers_tenant_id_id_key" UNIQUE("tenant_id","id")
);--> statement-breakpoint
ALTER TABLE "filler_rescue_answers" ADD CONSTRAINT "filler_rescue_answers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filler_rescue_answers" ADD CONSTRAINT "filler_rescue_answers_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filler_rescue_answers" ADD CONSTRAINT "filler_rescue_answers_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.filler_rescue_answers', 'tenant-shared', 'treatment', '{}', 'filler_rescue_set, clinical_values_adopt (src/modules/treatment/starting-values.ts)', 'the branch it is given for');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.filler_rescue_answers', 'never');--> statement-breakpoint
ALTER TABLE public.filler_rescue_answers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER filler_rescue_answers_guard BEFORE INSERT OR UPDATE OR DELETE ON public.filler_rescue_answers FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.filler_rescue_answers ENABLE ALWAYS TRIGGER filler_rescue_answers_guard;--> statement-breakpoint
CREATE TRIGGER filler_rescue_answers_no_truncate BEFORE TRUNCATE ON public.filler_rescue_answers FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.filler_rescue_answers ENABLE ALWAYS TRIGGER filler_rescue_answers_no_truncate;--> statement-breakpoint
CREATE INDEX "filler_rescue_answers_branch_idx" ON "filler_rescue_answers" USING btree ("tenant_id","branch_id","confirmed_at");--> statement-breakpoint
CREATE TABLE "clinical_values_adopted" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"confirmed_by" uuid NOT NULL,
	"confirmed_as" text NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "clinical_values_adopted_check" CHECK ("clinical_values_adopted"."confirmed_as" = 'facility_head'),
	CONSTRAINT "clinical_values_adopted_tenant_id_id_key" UNIQUE("tenant_id","id")
);--> statement-breakpoint
ALTER TABLE "clinical_values_adopted" ADD CONSTRAINT "clinical_values_adopted_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_values_adopted" ADD CONSTRAINT "clinical_values_adopted_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_values_adopted" ADD CONSTRAINT "clinical_values_adopted_confirmed_by_fk" FOREIGN KEY ("tenant_id","confirmed_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.clinical_values_adopted', 'tenant-shared', 'treatment', '{}', 'clinical_values_adopt (src/modules/treatment/starting-values.ts)', 'the branch that took the list over');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.clinical_values_adopted', 'never');--> statement-breakpoint
ALTER TABLE public.clinical_values_adopted ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER clinical_values_adopted_guard BEFORE INSERT OR UPDATE OR DELETE ON public.clinical_values_adopted FOR EACH ROW EXECUTE FUNCTION public.safety_insert_only();--> statement-breakpoint
ALTER TABLE public.clinical_values_adopted ENABLE ALWAYS TRIGGER clinical_values_adopted_guard;--> statement-breakpoint
CREATE TRIGGER clinical_values_adopted_no_truncate BEFORE TRUNCATE ON public.clinical_values_adopted FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.clinical_values_adopted ENABLE ALWAYS TRIGGER clinical_values_adopted_no_truncate;--> statement-breakpoint
CREATE INDEX "clinical_values_adopted_branch_idx" ON "clinical_values_adopted" USING btree ("tenant_id","branch_id","confirmed_at");--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ALTER COLUMN "rule_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ADD COLUMN "pair_rule_id" uuid;--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ADD CONSTRAINT "treatment_interval_reasons_pair_fk" FOREIGN KEY ("tenant_id","pair_rule_id") REFERENCES "public"."treatment_pair_rules"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.treatment_interval_reasons ADD CONSTRAINT "treatment_interval_reasons_rule_check" CHECK (num_nonnulls("rule_id", "pair_rule_id") >= 1);--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('clinical_values_changed', 'Angka awal klinis diubah di cabang lain', '{facility_head}', '{clinical_values_adopted}', false);--> statement-breakpoint

-- ── 1. Whose numbers count here ─────────────────────────────────────────────────────────────────────────────────────
-- Confirmed at this branch, or taken over by it afterwards. Without a branch (owner, Admin Pusat, Central CS) the clinic's list.
CREATE FUNCTION public.clinical_value_here(p_tenant uuid, p_branch uuid, p_from uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_branch IS NULL OR p_from IS NOT DISTINCT FROM p_branch
      OR EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.confirmed_at >= p_at)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_value_here(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.interval_rule_here(p_tenant uuid, p_branch uuid, p_item uuid, p_on date) RETURNS public.service_interval_rules
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.* FROM public.service_interval_rules r WHERE r.tenant_id = p_tenant AND r.item_id = p_item AND r.effective_from <= p_on
     AND (r.everywhere OR public.clinical_value_here(p_tenant, p_branch, r.branch_id, r.confirmed_at))
   ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_rule_here(uuid, uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.pair_rules_here(p_tenant uuid, p_branch uuid, p_on date) RETURNS public.treatment_pair_rules
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.* FROM public.treatment_pair_rules r WHERE r.tenant_id = p_tenant AND r.effective_from <= p_on AND public.clinical_value_here(p_tenant, p_branch, r.branch_id, r.confirmed_at)
   ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pair_rules_here(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
-- The kind a sort has in the pair table. Hair removal of the body, infusions and body care have none: the app does not know the area.
CREATE FUNCTION public.pair_kind(p_sort text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_sort IN ('peel_light','microneedling','laser_toning','ipl_face','hair_face','laser_other') THEN 'light' WHEN p_sort IN ('laser_ablative','peel_medium') THEN 'heavy'
              WHEN p_sort = 'skin_booster' THEN 'booster' WHEN p_sort IN ('filler','toxin','threads','rf','hifu','facial') THEN p_sort END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pair_kind(text) FROM PUBLIC;--> statement-breakpoint
-- One number for every service at a glance: what a page showed, so that a change in another tab or branch refuses the confirmation.
CREATE FUNCTION public.clinical_values_token(p_tenant uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT md5(coalesce((SELECT r.id::text FROM public.service_interval_rules r WHERE r.tenant_id = p_tenant ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1), '') || ':'
          || coalesce((SELECT r.id::text FROM public.treatment_pair_rules r WHERE r.tenant_id = p_tenant ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1), ''))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values_token(uuid) FROM PUBLIC;--> statement-breakpoint
-- A doctor (or dentist) with an STR and an SIP of this branch that are valid now; credential_valid alone also holds for a nurse who heads a clinic.
CREATE FUNCTION public.clinical_values_licensed(p_tenant uuid, p_staff uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.credential_valid(p_staff, p_branch, clock_timestamp()) AND EXISTS (SELECT 1 FROM public.staff_credentials c JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = p_branch
    WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.kind = 'sip' AND c.branch_id = p_branch AND c.profession IN ('dokter','dokter_gigi') AND c.state = 'verified'
      AND c.valid_from <= (clock_timestamp() AT TIME ZONE b.timezone)::date AND (c.expires_on IS NULL OR c.expires_on >= (clock_timestamp() AT TIME ZONE b.timezone)::date))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values_licensed(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- ── 2. Confirming ───────────────────────────────────────────────────────────────────────────────────────────────────
-- Everything one confirmation does stands on this person and this licence. The lock makes two confirmations wait for each other.
CREATE FUNCTION public.clinical_values_actor(p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() x;
  IF role <> 'facility_head' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the responsible doctor confirms this' USING ERRCODE = '42501';
  END IF;
  IF branch_id IS NULL OR p_branch IS DISTINCT FROM branch_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: not your active branch' USING ERRCODE = '42501';
  END IF;
  IF NOT public.clinical_values_licensed(tenant_id, staff_id, branch_id) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: doctor_licence' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('clinical_values:' || tenant_id::text, 0));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values_actor(uuid) FROM PUBLIC;--> statement-breakpoint
-- One service. interval_rule_set: 0258 body; the checks and the row moved here, so that one service and the whole list pass the same ones.
CREATE FUNCTION public.interval_rule_put(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_today date;
  v_from date;
  v_days integer;
  v_moments jsonb;
  v_source text;
  v_sort text;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = p_tenant AND i.id = p_item AND i.kind = 'service') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: service not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'min_days' - 'moments' - 'source' - 'effective_from' - 'sort' <> '{}'::jsonb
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
  v_today := public.safety_today(p_tenant, p_branch);
  v_from := public.safety_date(p, 'effective_from');
  IF v_from < v_today OR v_from > v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: effective_from' USING ERRCODE = '22023';
  END IF;
  -- the sort chosen on Angka Awal Klinis stays when the numbers change; only that page sends it
  v_sort := CASE WHEN p ? 'sort' THEN p ->> 'sort' ELSE (SELECT r.sort FROM public.service_interval_rules r WHERE r.tenant_id = p_tenant AND r.item_id = p_item ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1) END;
  IF v_sort NOT IN ('facial','body','peel_light','peel_medium','microneedling','laser_toning','ipl_face','hair_face','hair_body','laser_other','laser_ablative','rf','hifu','toxin','filler','skin_booster','injection_other','infusion','threads') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: sort' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.service_interval_rules (tenant_id, item_id, min_days, moments, source, effective_from, confirmed_by, confirmed_as, sort, branch_id)
  VALUES (p_tenant, p_item, v_days, v_moments, v_source, v_from, p_staff, p_role, v_sort, p_branch) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'catalog_item', p_item, 'success', 'service_interval_confirmed');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_rule_put(uuid, uuid, uuid, text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.interval_rule_set(p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.clinical_values_actor(NULLIF(current_setting('app.active_branch_id', true), '')::uuid);
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p ? 'sort' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: interval' USING ERRCODE = '22023';
  END IF;
  v_id := public.interval_rule_put(a.tenant_id, a.branch_id, a.staff_id, a.role, p_item, p - 'seen');
  IF (SELECT r.id::text FROM public.service_interval_rules r WHERE r.tenant_id = a.tenant_id AND r.item_id = p_item AND r.id <> v_id ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1) IS DISTINCT FROM p ->> 'seen' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: interval_changed' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
  SELECT a.tenant_id, 'interval_rule_changed', 'facility_head', b.id, 'catalog_item', p_item, a.staff_id FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> a.branch_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
-- interval_rule_get: 0258 body; `now` is what works at the active branch, `licensed` says whether this person may confirm.
CREATE OR REPLACE FUNCTION public.interval_rule_get(p_item uuid) RETURNS jsonb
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
  RETURN jsonb_build_object('today', v_today, 'licensed', a.role = 'facility_head' AND public.clinical_values_licensed(a.tenant_id, a.staff_id, a.branch_id),
    'now', (SELECT public.interval_rule_json(r) FROM public.interval_rule_here(a.tenant_id, a.branch_id, p_item, v_today) r WHERE r.id IS NOT NULL),
    'rows', coalesce((SELECT jsonb_agg(public.interval_rule_json(r) ORDER BY r.confirmed_at DESC, r.id DESC) FROM public.service_interval_rules r WHERE r.tenant_id = a.tenant_id AND r.item_id = p_item), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- The answer to "what happens when filler blocks a vessel" (C11). An own product carries a medicine permit; a cosmetic number (NA to NE) is refused.
CREATE FUNCTION public.filler_rescue_put(p_tenant uuid, p_branch uuid, p_staff uuid, p_role text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k text := p ->> 'kind';
  v_today date := public.safety_today(p_tenant, p_branch);
  v_asked date;
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR coalesce(k, '') NOT IN ('own','hospital','not_offered')
     OR p - (CASE k WHEN 'own' THEN ARRAY['kind','product','license_no'] WHEN 'hospital' THEN ARRAY['kind','hospital','phone','minutes','asked_on','contact'] ELSE ARRAY['kind'] END) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue' USING ERRCODE = '22023';
  END IF;
  IF k = 'own' AND coalesce(p ->> 'license_no', '') ~* '^\s*N[A-E][ .-]*\d' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue_cosmetic' USING ERRCODE = '22023';
  END IF;
  IF k = 'hospital' THEN
    IF coalesce(p ->> 'minutes', '') !~ '^\d{1,3}$' OR (p ->> 'minutes')::integer NOT BETWEEN 1 AND 600 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue_minutes' USING ERRCODE = '22023';
    END IF;
    v_asked := public.safety_date(p, 'asked_on');
    IF v_asked > v_today OR v_asked < v_today - 183 THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: rescue_asked_on' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.filler_rescue_answers (tenant_id, branch_id, kind, product, license_no, hospital, phone, minutes, asked_on, contact, confirmed_by, confirmed_as)
  VALUES (p_tenant, p_branch, k, public.safety_text(p, 'product', 2, 120, k = 'own'), public.safety_text(p, 'license_no', 3, 60, k = 'own'), public.safety_text(p, 'hospital', 3, 120, k = 'hospital'),
          public.safety_text(p, 'phone', 5, 30, k = 'hospital'), (p ->> 'minutes')::smallint, v_asked, public.safety_text(p, 'contact', 2, 120, k = 'hospital'), p_staff, p_role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'filler_rescue_answer', v_id, 'success', 'filler_rescue_answered');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.filler_rescue_put(uuid, uuid, uuid, text, jsonb) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.filler_rescue_set(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.clinical_values_actor(p_branch);
BEGIN
  RETURN public.filler_rescue_put(a.tenant_id, a.branch_id, a.staff_id, a.role, p);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.filler_rescue_set(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.filler_rescue_set(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- The newest answer of a branch; asked again after six months (our choice).
CREATE FUNCTION public.filler_rescue_json(p_tenant uuid, p_branch uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('kind', r.kind, 'product', r.product, 'license_no', r.license_no, 'hospital', r.hospital, 'phone', r.phone, 'minutes', r.minutes, 'asked_on', r.asked_on, 'contact', r.contact,
           'at', r.confirmed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.confirmed_by), 'due', r.confirmed_at + interval '6 months' < clock_timestamp()))
    FROM public.filler_rescue_answers r WHERE r.tenant_id = p_tenant AND r.branch_id = p_branch ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.filler_rescue_json(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Everything the page confirms, in one transaction: all rows or none. p: {seen, services: [{item_id, sort, min_days, moments, source}], pairs: {"filler>light": 28}?,
-- pairs_source?, kit: {place, contents}?, rescue: {...}?, hold_from: date?}. Even without a row it takes over what another branch confirmed.
CREATE FUNCTION public.clinical_values_adopt(p_branch uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.clinical_values_actor(p_branch);
  s jsonb;
  v_today date := public.safety_today(a.tenant_id, a.branch_id);
  v_id uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'seen' - 'services' - 'pairs' - 'pairs_source' - 'kit' - 'rescue' - 'hold_from' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'services') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'services') > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: values' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'seen' IS DISTINCT FROM public.clinical_values_token(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: interval_changed' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p -> 'services') x WHERE jsonb_typeof(x) <> 'object' OR coalesce(x ->> 'item_id', '') !~ '^[0-9a-f-]{36}$' OR NOT x ? 'sort' OR x ->> 'sort' IS NULL)
     OR (SELECT count(*) <> count(DISTINCT x ->> 'item_id') FROM jsonb_array_elements(p -> 'services') x) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: values' USING ERRCODE = '22023';
  END IF;
  FOR s IN SELECT x FROM jsonb_array_elements(p -> 'services') x ORDER BY x ->> 'item_id' LOOP
    PERFORM public.interval_rule_put(a.tenant_id, a.branch_id, a.staff_id, a.role, (s ->> 'item_id')::uuid, s - 'item_id' || jsonb_build_object('effective_from', v_today));
  END LOOP;
  IF jsonb_typeof(p -> 'pairs') = 'object' THEN
    IF EXISTS (SELECT 1 FROM jsonb_each(p -> 'pairs') x WHERE x.key !~ '^(filler|toxin|threads|rf|hifu|light|heavy|booster|facial)>(filler|toxin|threads|rf|hifu|light|heavy|booster|facial)$'
                 OR jsonb_typeof(x.value) <> 'number' OR x.value::text !~ '^\d{1,3}$' OR x.value::text::integer NOT BETWEEN 1 AND 365) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: pairs' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.treatment_pair_rules (tenant_id, branch_id, pairs, source, effective_from, confirmed_by, confirmed_as)
    VALUES (a.tenant_id, a.branch_id, p -> 'pairs', public.safety_text(p, 'pairs_source', 3, 2000, true), v_today, a.staff_id, a.role);
  ELSIF p ? 'pairs' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: pairs' USING ERRCODE = '22023';
  END IF;
  IF p ? 'kit' THEN PERFORM public.emergency_kit_list_set(a.branch_id, p -> 'kit'); END IF;
  IF p ? 'rescue' THEN PERFORM public.filler_rescue_put(a.tenant_id, a.branch_id, a.staff_id, a.role, p -> 'rescue'); END IF;
  IF p ? 'hold_from' THEN
    PERFORM public.delegation_hold_set(a.branch_id, jsonb_build_object('from', p ->> 'hold_from', 'reason', 'Dikonfirmasi bersama Angka Awal Klinis.'));
  END IF;
  INSERT INTO public.clinical_values_adopted (tenant_id, branch_id, confirmed_by, confirmed_as) VALUES (a.tenant_id, a.branch_id, a.staff_id, a.role) RETURNING id INTO v_id;
  IF jsonb_array_length(p -> 'services') > 0 OR p ? 'pairs' THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
    SELECT a.tenant_id, 'clinical_values_changed', 'facility_head', b.id, 'clinical_values_adopted', v_id, a.staff_id FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id <> a.branch_id;
  END IF;
  PERFORM public.audit_append('settings_change', 'clinical_values_adopted', v_id, 'success', 'clinical_values_adopted');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values_adopt(uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinical_values_adopt(uuid, jsonb) TO clinic_app;--> statement-breakpoint
-- The active services of the clinic and the sort, numbers and state each has.
CREATE FUNCTION public.clinical_value_services(p_tenant uuid) RETURNS TABLE (item_id uuid, version_id uuid, name text, category text, devices jsonb, aftercare boolean)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.id, v.id, v.name, v.category, coalesce((SELECT jsonb_agg(r.code ORDER BY r.code) FROM public.service_resources r WHERE r.tenant_id = v.tenant_id AND r.version_id = v.id AND r.kind = 'device'), '[]'::jsonb),
         nullif(btrim(v.aftercare_text), '') IS NOT NULL
    FROM public.catalog_items i JOIN public.catalog_versions v ON v.tenant_id = i.tenant_id AND v.item_id = i.id AND v.state = 'active'
   WHERE i.tenant_id = p_tenant AND i.kind = 'service' AND v.category IS DISTINCT FROM 'consultation'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_value_services(uuid) FROM PUBLIC;--> statement-breakpoint
-- The page. Facility head only: the responsible doctor of the active branch.
CREATE FUNCTION public.clinical_values() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_today date;
  v_pairs public.treatment_pair_rules;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role <> 'facility_head' OR a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the responsible doctor confirms this' USING ERRCODE = '42501';
  END IF;
  v_today := public.safety_today(a.tenant_id, a.branch_id);
  SELECT * INTO v_pairs FROM public.treatment_pair_rules r WHERE r.tenant_id = a.tenant_id ORDER BY r.confirmed_at DESC, r.id DESC LIMIT 1;
  RETURN jsonb_build_object('today', v_today, 'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'seen', public.clinical_values_token(a.tenant_id),
    'licensed', public.clinical_values_licensed(a.tenant_id, a.staff_id, a.branch_id),
    'adopted', (SELECT jsonb_build_object('at', x.confirmed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.confirmed_by))
       FROM public.clinical_values_adopted x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id ORDER BY x.confirmed_at DESC, x.id DESC LIMIT 1),
    'services', coalesce((SELECT jsonb_agg(jsonb_build_object('item_id', c.item_id, 'name', c.name, 'category', c.category, 'devices', c.devices, 'aftercare', c.aftercare, 'sort', r.sort,
          'rule', CASE WHEN r.id IS NOT NULL THEN public.interval_rule_json(r) || jsonb_build_object('here', r.everywhere OR public.clinical_value_here(a.tenant_id, a.branch_id, r.branch_id, r.confirmed_at)) END) ORDER BY c.category NULLS LAST, lower(c.name), c.item_id)
       FROM public.clinical_value_services(a.tenant_id) c
       LEFT JOIN LATERAL (SELECT x.* FROM public.service_interval_rules x WHERE x.tenant_id = a.tenant_id AND x.item_id = c.item_id ORDER BY x.confirmed_at DESC, x.id DESC LIMIT 1) r ON true), '[]'::jsonb),
    'pairs', CASE WHEN v_pairs.id IS NOT NULL THEN jsonb_build_object('pairs', v_pairs.pairs, 'at', v_pairs.confirmed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = v_pairs.confirmed_by),
       'here', public.clinical_value_here(a.tenant_id, a.branch_id, v_pairs.branch_id, v_pairs.confirmed_at)) END,
    'kit', (SELECT jsonb_build_object('place', l.place, 'contents', l.contents) FROM public.emergency_kit_lists l WHERE l.tenant_id = a.tenant_id AND l.branch_id = a.branch_id ORDER BY l.set_at DESC, l.id DESC LIMIT 1),
    'rescue', public.filler_rescue_json(a.tenant_id, a.branch_id), 'hold_from', public.delegation_hold_from(a.tenant_id, a.branch_id),
    -- who does a kind of treatment on a doctor's word without a valid paper today
    'papers', (SELECT jsonb_build_object('staff', count(DISTINCT x.staff_id), 'kinds', count(DISTINCT x.category)) FROM (
        SELECT s.id AS staff_id, c.category FROM public.clinical_value_services(a.tenant_id) c CROSS JOIN public.staff s
         WHERE s.tenant_id = a.tenant_id AND c.category IS NOT NULL AND public.consent_staff_role(a.tenant_id, s.id, a.branch_id, 'nurse')
           AND public.consent_mode(a.tenant_id, a.branch_id, s.id, c.version_id) = 'supervised' AND public.delegation_state(a.tenant_id, a.branch_id, s.id, c.category, v_today) <> 'valid') x));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinical_values() TO clinic_app;--> statement-breakpoint
-- What is still open, per branch, for the homes of the facility head (active branch) and the Owner or Admin Pusat (every branch). Counts only.
CREATE FUNCTION public.clinical_values_open() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['facility_head','owner','admin_pusat']) OR a.role = 'facility_head' AND a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read this' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', b.id, 'branch', b.name, 'services', n.services, 'without', n.without,
      'adopted', EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.id),
      'newer', n.newer + coalesce((SELECT 1 FROM public.treatment_pair_rules r WHERE r.tenant_id = b.tenant_id AND NOT public.clinical_value_here(b.tenant_id, b.id, r.branch_id, r.confirmed_at) AND NOT EXISTS (SELECT 1 FROM public.treatment_pair_rules y WHERE y.tenant_id = r.tenant_id AND (y.confirmed_at, y.id) > (r.confirmed_at, r.id))), 0),
      'rescue', CASE WHEN NOT n.filler THEN 'none' ELSE coalesce((SELECT CASE WHEN (j ->> 'due')::boolean THEN 'due' ELSE j ->> 'kind' END FROM public.filler_rescue_json(b.tenant_id, b.id) j), 'missing') END,
      'kit_never', n.kit AND NOT EXISTS (SELECT 1 FROM public.logbook_entries e WHERE e.tenant_id = b.tenant_id AND e.branch_id = b.id AND e.kind = 'emergency_kit' AND e.kit_event = 'check')) ORDER BY b.name, b.id)
    FROM public.branches b CROSS JOIN LATERAL (
      SELECT count(*) AS services, count(*) FILTER (WHERE (public.interval_rule_here(b.tenant_id, b.id, c.item_id, public.safety_today(b.tenant_id, b.id))).id IS NULL) AS without,
             count(*) FILTER (WHERE r.id IS NOT NULL AND NOT r.everywhere AND NOT public.clinical_value_here(b.tenant_id, b.id, r.branch_id, r.confirmed_at)) AS newer,
             coalesce(bool_or(c.category = 'filler'), false) AS filler, coalesce(bool_or(c.category IN ('filler','toxin','threads','injection','infusion','laser_ablative','laser_non_ablative')), false) AS kit
        FROM public.clinical_value_services(b.tenant_id) c
        LEFT JOIN LATERAL (SELECT x.* FROM public.service_interval_rules x WHERE x.tenant_id = b.tenant_id AND x.item_id = c.item_id ORDER BY x.confirmed_at DESC, x.id DESC LIMIT 1) r ON true) n
   WHERE b.tenant_id = a.tenant_id AND (a.role <> 'facility_head' OR b.id = a.branch_id)), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.clinical_values_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.clinical_values_open() TO clinic_app;--> statement-breakpoint
-- C11: goods with a cosmetic number (NA to NE) that the clinic keeps or uses as something to inject: a toxin, a vial, or a material of an injecting service. Ids only.
CREATE FUNCTION public.stock_cosmetic_injected() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['pharmacist','purchasing','owner','admin_pusat','manager','facility_head','finance','auditor']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read this' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(s.id ORDER BY s.id) FROM public.stock_items s WHERE s.tenant_id = a.tenant_id AND s.registration_no ~* '^\s*N[A-E][ .-]*\d'
     AND (s.toxin OR s.vial_size IS NOT NULL OR EXISTS (SELECT 1 FROM public.pharmacy_recipe_items r JOIN public.catalog_versions v ON v.tenant_id = r.tenant_id AND v.id = r.catalog_version_id AND v.state = 'active'
          WHERE r.tenant_id = s.tenant_id AND r.stock_item_id = s.id AND v.category IN ('injection','filler','toxin','microneedling','infusion')))), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_cosmetic_injected() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_cosmetic_injected() TO clinic_app;--> statement-breakpoint

-- ── 3. Too early? ───────────────────────────────────────────────────────────────────────────────────────────────────
-- interval_early (0258) with the branch: the numbers that work there.
CREATE FUNCTION public.interval_early_here(p_tenant uuid, p_branch uuid, p_patient uuid, p_item uuid, p_on date, p_not uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('days', p_on - l.d, 'min_days', r.min_days, 'last_on', l.d, 'from', l.d + r.min_days, 'rule_id', r.id)
    FROM public.interval_rule_here(p_tenant, p_branch, p_item, p_on) r, (SELECT public.interval_last_on(p_tenant, p_patient, p_item, p_not) AS d) l
   WHERE r.min_days IS NOT NULL AND l.d IS NOT NULL AND p_on >= l.d AND p_on < l.d + r.min_days
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.interval_early_here(uuid, uuid, uuid, uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint
-- A different treatment before this one: the pair whose advised day is the latest. The app does not know the area, so every text says "area yang sama". Treatments of
-- the same visit (p_not) are left out: what is planned together is decided together.
CREATE FUNCTION public.pair_early_here(p_tenant uuid, p_branch uuid, p_patient uuid, p_item uuid, p_on date, p_not uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('name', q.name, 'days', p_on - q.d, 'min_days', q.n, 'last_on', q.d, 'from', q.d + q.n, 'rule_id', q.rule_id)
    FROM (SELECT x.name, x.d, k.id AS rule_id, (k.pairs ->> (public.pair_kind((public.interval_rule_here(p_tenant, p_branch, x.item_id, p_on)).sort) || '>' || t.kind))::integer AS n
            FROM (SELECT public.pair_kind((public.interval_rule_here(p_tenant, p_branch, p_item, p_on)).sort) AS kind) t
            CROSS JOIN LATERAL public.pair_rules_here(p_tenant, p_branch, p_on) k
            CROSS JOIN LATERAL (
              SELECT cv.item_id, (array_agg(cv.name ORDER BY e.finished_at DESC, e.id DESC))[1] AS name, max((e.finished_at AT TIME ZONE b.timezone)::date) AS d
                FROM public.visits v
                JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND e.id IS DISTINCT FROM p_not AND v.id IS DISTINCT FROM p_not
                JOIN public.plan_items i ON i.tenant_id = e.tenant_id AND i.id = e.plan_item_id
                JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id AND cv.item_id <> p_item
                JOIN public.branches b ON b.tenant_id = e.tenant_id AND b.id = e.branch_id
               WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
               GROUP BY cv.item_id) x
           WHERE t.kind IS NOT NULL AND k.id IS NOT NULL) q
   WHERE q.n IS NOT NULL AND p_on >= q.d AND p_on < q.d + q.n
   ORDER BY q.d + q.n DESC, q.d DESC, q.name LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pair_early_here(uuid, uuid, uuid, uuid, date, uuid) FROM PUBLIC;--> statement-breakpoint
-- interval_booking_check: 0258 body; the numbers of the active branch, and a different treatment before this one (`other`: the desk reads no name and no days).
CREATE OR REPLACE FUNCTION public.interval_booking_check(p_patient uuid, p_version uuid, p_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_item uuid;
  v_own jsonb;
  v_pair jsonb;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager','fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not book' USING ERRCODE = '42501';
  END IF;
  SELECT cv.item_id INTO v_item FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.id = p_version;
  IF v_item IS NULL OR p_on IS NULL OR NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient or service not found' USING ERRCODE = 'P0002';
  END IF;
  v_own := public.interval_early_here(a.tenant_id, a.branch_id, p_patient, v_item, p_on, NULL);
  v_pair := public.pair_early_here(a.tenant_id, a.branch_id, p_patient, v_item, p_on, NULL);
  RETURN CASE WHEN v_pair IS NOT NULL AND (v_own IS NULL OR v_pair ->> 'from' > v_own ->> 'from') THEN jsonb_build_object('days', v_pair -> 'days', 'from', v_pair -> 'from', 'other', true)
              WHEN v_own IS NOT NULL THEN jsonb_build_object('days', v_own -> 'days', 'from', v_own -> 'from') END;
END
$$;--> statement-breakpoint
-- interval_visit: 0268 body; the numbers of the branch, `pairs` beside `early`, and `adopted` (the branch confirmed the starting values, so the advice is shown).
CREATE OR REPLACE FUNCTION public.interval_visit(p_visit uuid) RETURNS jsonb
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
    'adopted', EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id),
    'early', coalesce((SELECT jsonb_object_agg(t.id, x.j - 'rule_id')
       FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
       JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       CROSS JOIN LATERAL (SELECT public.interval_early_here(v.tenant_id, v.branch_id, v.patient_id, cv.item_id, v_today, v.id) AS j) x
      WHERE c.tenant_id = v.tenant_id AND c.state = 'active' AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id))) AND x.j IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = t.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id)), '{}'::jsonb),
    'pairs', coalesce((SELECT jsonb_object_agg(t.id, x.j - 'rule_id')
       FROM public.care_plans c JOIN public.plan_items t ON t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL
       JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       CROSS JOIN LATERAL (SELECT public.pair_early_here(v.tenant_id, v.branch_id, v.patient_id, cv.item_id, v_today, v.id) AS j) x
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
          FROM public.interval_rule_here(e.tenant_id, e.branch_id, cv.item_id, (e.finished_at AT TIME ZONE b.timezone)::date) r, jsonb_array_elements(r.moments) x WHERE x ->> 'by' = 'kontrol') m
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND m.days IS NOT NULL), '{}'::jsonb),
    -- the finished filler treatments: each gets a card for the patient (rulebook 118)
    'filler', coalesce((SELECT jsonb_agg(e.plan_item_id ORDER BY e.finished_at, e.id) FROM public.treatment_executions e
       JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
      WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.state = 'finished' AND e.outcome <> 'clinic_stop' AND cv.category = 'filler'), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- treatment_interval_reason: 0268 body; the reason answers the own interval, the pair, or both.
CREATE OR REPLACE FUNCTION public.treatment_interval_reason(p_execution uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  e public.treatment_executions := public.treatment_execution_locked(a.tenant_id, a.branch_id, p_execution);
  v_item uuid;
  v_reason text := public.safety_text(jsonb_build_object('reason', p_reason), 'reason', 3, 500, true);
  v_patient uuid;
  j jsonb;
  o jsonb;
  v_id uuid;
BEGIN
  SELECT cv.item_id INTO v_item FROM public.plan_items t JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id WHERE t.tenant_id = e.tenant_id AND t.id = e.plan_item_id;
  v_patient := (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id);
  j := public.interval_early_here(e.tenant_id, e.branch_id, v_patient, v_item, public.safety_today(e.tenant_id, e.branch_id), e.visit_id);
  o := public.pair_early_here(e.tenant_id, e.branch_id, v_patient, v_item, public.safety_today(e.tenant_id, e.branch_id), e.visit_id);
  IF j IS NULL AND o IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.treatment_interval_reasons (tenant_id, branch_id, visit_id, execution_id, rule_id, pair_rule_id, last_on, days, reason, written_by, written_as)
  VALUES (e.tenant_id, e.branch_id, e.visit_id, e.id, (j ->> 'rule_id')::uuid, (o ->> 'rule_id')::uuid, (coalesce(j, o) ->> 'last_on')::date, (coalesce(j, o) ->> 'days')::integer, v_reason, a.staff_id, a.role) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'treatment_execution', e.id, 'success', 'treatment_earlier_than_advised');
  RETURN v_id;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'ERR_VERSION_CONFLICT: reason_written' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
-- control_terms: 0268 body; the days the branch of the bill works with.
CREATE OR REPLACE FUNCTION public.control_terms(p_tenant uuid, p_line uuid, OUT allowed integer, OUT until date, OUT moments date[])
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.invoice_lines;
  i public.invoices;
  cv public.catalog_versions;
  v_tz text;
  v_bought date;
  v_done date[];
  v_days integer[];
  v_people uuid[];
BEGIN
  SELECT * INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = p_line;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = p_tenant AND x.id = l.invoice_id;
  SELECT * INTO cv FROM public.catalog_versions x WHERE x.tenant_id = p_tenant AND x.id = l.catalog_version_id;
  SELECT b.timezone INTO v_tz FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = i.branch_id;
  v_bought := (i.issued_at AT TIME ZONE v_tz)::date;
  v_people := public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, i.patient_id));
  SELECT coalesce(array_agg((m ->> 'day')::integer ORDER BY (m ->> 'day')::integer), '{}') INTO v_days
    FROM public.interval_rule_here(p_tenant, i.branch_id, cv.item_id, v_bought) r, jsonb_array_elements(r.moments) m WHERE m ->> 'by' = 'kontrol';
  IF cardinality(v_days) > 0 THEN
    SELECT array_agg(x.d) INTO v_done FROM (SELECT (e.finished_at AT TIME ZONE v_tz)::date AS d
      FROM public.visits v JOIN public.treatment_executions e ON e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.counted
      JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions x ON x.tenant_id = t.tenant_id AND x.id = t.catalog_version_id AND x.item_id = cv.item_id
     WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (v_people) AND (e.finished_at AT TIME ZONE v_tz)::date >= v_bought
     GROUP BY 1 ORDER BY 1 LIMIT greatest(l.quantity, 1)) x;
    SELECT array_agg(d + n ORDER BY d + n) INTO moments FROM unnest(coalesce(v_done, ARRAY[v_bought])) d, unnest(v_days) n;
  ELSE
    -- the sessions of a package that were done on the buyer; a session given to a family member is that person's
    SELECT array_agg(x.d + (m ->> 'day')::integer ORDER BY x.d + (m ->> 'day')::integer) INTO moments
      FROM (SELECT s.service_item_id, (s.redeemed_at AT TIME ZONE v_tz)::date AS d FROM public.packages k JOIN public.package_sessions s ON s.tenant_id = k.tenant_id AND s.package_id = k.id AND s.state = 'redeemed'
             WHERE k.tenant_id = p_tenant AND k.invoice_line_id = l.id AND (s.beneficiary_patient_id IS NULL OR s.beneficiary_patient_id = ANY (v_people))
             GROUP BY 1, 2) x
      CROSS JOIN LATERAL public.interval_rule_here(p_tenant, i.branch_id, x.service_item_id, x.d) r CROSS JOIN LATERAL jsonb_array_elements(r.moments) m WHERE m ->> 'by' = 'kontrol';
  END IF;
  moments := coalesce(moments, '{}');
  allowed := least(greatest(coalesce(cv.control_count, 0), cardinality(moments)), 20); -- 20: the most one line can hold (control_schedule)
  IF allowed > 0 THEN
    until := greatest(v_bought + coalesce(cv.control_validity_days, 0), moments[cardinality(moments)]);
  END IF;
END
$$;--> statement-breakpoint

-- ── 4. Calls and closed days (C7) ───────────────────────────────────────────────────────────────────────────────────
-- Open: opening hours on that weekday and no closure for the whole day. A branch without opening hours counts as open every day.
CREATE FUNCTION public.branch_open_on(p_tenant uuid, p_branch uuid, p_day date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT (NOT EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch)
          OR EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.weekday = extract(dow FROM p_day)))
     AND NOT EXISTS (SELECT 1 FROM public.branch_closures c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch AND c.closed_on = p_day AND c.from_time IS NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_open_on(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
-- The first open day from p_day on; p_day itself when nothing opens within two months.
CREATE FUNCTION public.branch_next_open(p_tenant uuid, p_branch uuid, p_day date) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT p_day + n FROM generate_series(0, 60) n WHERE public.branch_open_on(p_tenant, p_branch, p_day + n) ORDER BY n LIMIT 1), p_day)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.branch_next_open(uuid, uuid, date) FROM PUBLIC;--> statement-breakpoint
-- A call that falls on a closed day and stayed there (filler day 1 and 3, wounding laser day 1), or whose day was closed later: from the last open day before it, it is
-- on today's list, to be made early or to be given to somebody.
CREATE FUNCTION public.followup_call_ahead(p_tenant uuid, p_branch uuid, p_due date, p_today date) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_due > p_today AND p_due <= p_today + 31 AND NOT EXISTS (SELECT 1 FROM generate_series(1, p_due - p_today) n WHERE public.branch_open_on(p_tenant, p_branch, p_today + n))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.followup_call_ahead(uuid, uuid, date, date) FROM PUBLIC;--> statement-breakpoint
-- treatment_executions_followup_calls: 0258 body; the numbers of the branch, and the closed-day rule.
CREATE OR REPLACE FUNCTION public.treatment_executions_followup_calls() RETURNS trigger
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
      SELECT DISTINCT NEW.tenant_id, NEW.branch_id, NEW.visit_id, d.on_day, d.on_day, coalesce(v_category IN ('filler','threads','laser_ablative'), false)
        FROM public.interval_rule_here(NEW.tenant_id, NEW.branch_id, v_item, v_day) r CROSS JOIN LATERAL jsonb_array_elements(r.moments) m
        CROSS JOIN LATERAL (SELECT CASE WHEN v_category = 'filler' AND (m ->> 'day')::integer IN (1, 3) OR v_category = 'laser_ablative' AND (m ->> 'day')::integer = 1 THEN v_day + (m ->> 'day')::integer
          ELSE public.branch_next_open(NEW.tenant_id, NEW.branch_id, v_day + (m ->> 'day')::integer) END AS on_day) d WHERE m ->> 'by' = 'telepon'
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
-- followup_call_list: 0258 body; `ahead` calls stand on today's list.
CREATE OR REPLACE FUNCTION public.followup_call_list(p_view text) RETURNS jsonb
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
             'last_at', l.made_at, 'last_by', l.by_name, 'complaint_id', l.complaint_id, 'ahead', c.closed_at IS NULL AND c.state = 'open' AND h.ahead)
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
      CROSS JOIN LATERAL (SELECT public.followup_call_ahead(c.tenant_id, c.branch_id, c.due_on, v_today) AS ahead) h
      LEFT JOIN LATERAL (SELECT x.made_at, x.answers, x.note, x.complaint_id, (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = x.tenant_id AND st.id = x.made_by) AS by_name
                           FROM public.followup_call_attempts x WHERE x.tenant_id = c.tenant_id AND x.call_id = c.id ORDER BY x.made_at DESC, x.id DESC LIMIT 1) l ON true
     WHERE c.tenant_id = a.tenant_id AND c.branch_id = a.branch_id
       AND CASE p_view WHEN 'closed' THEN c.closed_at > clock_timestamp() - interval '30 days'
             WHEN 'due' THEN c.closed_at IS NULL AND (c.due_on <= v_today OR h.ahead OR c.state = 'waiting_doctor' OR m.n >= 2 AND NOT s.sent)
             ELSE c.closed_at IS NULL AND c.due_on > v_today AND c.due_on <= v_today + 14 AND c.state = 'open' AND NOT h.ahead AND NOT (m.n >= 2 AND NOT s.sent) END), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- followup_call_record: 0268 body; a call that is on today's list ahead of a closed day may be recorded.
CREATE OR REPLACE FUNCTION public.followup_call_record(p_call uuid, p jsonb) RETURNS jsonb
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
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'result' - 'answers' - 'note' - 'seen' <> '{}'::jsonb OR coalesce(v_kind, '') NOT IN ('reached','missed','message_sent')
     OR (v_kind = 'reached') <> (p ? 'answers') OR v_kind <> 'reached' AND p ? 'note'
     OR p ? 'seen' AND (v_kind <> 'missed' OR jsonb_typeof(p -> 'seen') <> 'number' OR p ->> 'seen' !~ '^[0-9]{1,4}$') THEN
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
    IF c.first_due_on > v_today AND NOT public.followup_call_ahead(c.tenant_id, c.branch_id, c.first_due_on, v_today) THEN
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
    ELSIF c.due_on > v_today AND NOT public.followup_call_ahead(c.tenant_id, c.branch_id, c.due_on, v_today) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_due' USING ERRCODE = '55000';
    ELSIF (p ->> 'seen')::integer <> v_missed THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: missed_noted' USING ERRCODE = '55000';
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

-- ── 5. The room ─────────────────────────────────────────────────────────────────────────────────────────────────────
-- treatment_room_notes: 0238 body; how the session before ended stands beside its settings (C12), and the answer about a blocked vessel for a visit with filler (C11).
CREATE OR REPLACE FUNCTION public.treatment_room_notes(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.treatment_actor();
  v public.visits;
  v_today date;
  v_people uuid[];
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id <> a.branch_id OR NOT public.treatment_readable(v.tenant_id, v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  v_today := public.safety_today(v.tenant_id, v.branch_id);
  v_people := public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id));
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'device_lines_viewed');
  RETURN jsonb_build_object('rescue', public.filler_rescue_json(v.tenant_id, v.branch_id),
    -- C5, C6: what the patient said about pregnancy, breast feeding and isotretinoin, only where the branch confirmed the advice that is shown with it
    'advice', CASE WHEN EXISTS (SELECT 1 FROM public.clinical_values_adopted x WHERE x.tenant_id = v.tenant_id AND x.branch_id = v.branch_id) THEN jsonb_build_object(
      'pregnancy', coalesce((SELECT jsonb_agg(coalesce(k.corrected_value, f.value) ORDER BY f.id) FROM public.intakes i JOIN public.intake_facts f ON f.tenant_id = i.tenant_id AND f.intake_id = i.id AND f.kind = 'pregnancy'
          LEFT JOIN public.intake_verifications k ON k.tenant_id = f.tenant_id AND k.fact_id = f.id WHERE i.tenant_id = v.tenant_id AND i.visit_id = v.id AND i.state = 'sent'), '[]'::jsonb),
      'answers', coalesce((SELECT jsonb_strip_nulls(jsonb_build_object('pregnancy', x.safety_answers -> 'pregnancy', 'isotretinoin', x.safety_answers -> 'isotretinoin')) FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id), '{}'::jsonb)) END,
    'hold', coalesce(public.delegation_hold_from(v.tenant_id, v.branch_id) <= v_today, false),
    'away', coalesce((SELECT jsonb_agg(s.display_name ORDER BY s.display_name) FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_staff_role(v.tenant_id, s.id, v.branch_id, 'doctor')
        AND public.staff_on_leave(v.tenant_id, s.id, v.branch_id, v_today)), '[]'::jsonb),
    'devices', coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'overdue', EXISTS (SELECT 1 FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today),
        'type', d.device_type, 'due', (SELECT jsonb_agg(jsonb_build_object('kind', c.kind, 'on', c.next_due_on) ORDER BY c.next_due_on, c.kind) FROM public.device_schedules c WHERE c.tenant_id = d.tenant_id AND c.device_id = d.id AND c.active AND c.next_due_on < v_today)) ORDER BY d.label, d.id)
        FROM public.branch_devices d WHERE d.tenant_id = v.tenant_id AND d.branch_id = v.branch_id AND d.is_active AND d.device_type <> 'centrifuge'), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('plan_item_id', t.id, 'category', cv.category,
        'uses_device', coalesce(cv.category IN ('laser_ablative','laser_non_ablative','microneedling'), false) OR EXISTS (SELECT 1 FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device' AND r.code <> 'centrifuge'),
        'device_types', coalesce((SELECT jsonb_agg(DISTINCT r.code) FROM public.service_resources r WHERE r.tenant_id = cv.tenant_id AND r.version_id = cv.id AND r.kind = 'device'), '[]'::jsonb),
        'delegations', CASE WHEN cv.category IS NULL THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object('staff_id', s.id, 'name', s.display_name, 'state', public.delegation_state(v.tenant_id, v.branch_id, s.id, cv.category, v_today)) ORDER BY s.display_name, s.id)
            FROM public.staff s WHERE s.tenant_id = v.tenant_id AND public.consent_mode(v.tenant_id, v.branch_id, s.id, t.catalog_version_id) = 'supervised'), '[]'::jsonb) END,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'device_id', l.device_id, 'device', d.label, 'area', l.area, 'settings', l.settings, 'by', s.display_name, 'at', l.recorded_at) ORDER BY l.recorded_at, l.id)
            FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.branch_devices d ON d.tenant_id = l.tenant_id AND d.id = l.device_id
            JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.recorded_by
           WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)), '[]'::jsonb),
        'confirmed', (SELECT jsonb_build_object('by', s.display_name, 'at', f.confirmed_at, 'note', f.note) FROM public.treatment_confirmations f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.id = f.execution_id
            JOIN public.staff s ON s.tenant_id = f.tenant_id AND s.id = f.confirmed_by WHERE f.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id ORDER BY f.confirmed_at DESC LIMIT 1),
        'previous', coalesce((SELECT jsonb_agg(q.j) FROM (
            SELECT DISTINCT ON (l.device_id) jsonb_build_object('device_id', l.device_id, 'area', l.area, 'settings', l.settings, 'at', e.started_at, 'outcome', e.outcome, 'stop_reason', e.stop_reason) AS j
              FROM public.treatment_device_lines l JOIN public.treatment_executions e ON e.tenant_id = l.tenant_id AND e.id = l.execution_id JOIN public.visits o ON o.tenant_id = e.tenant_id AND o.id = e.visit_id
              JOIN public.plan_items ot ON ot.tenant_id = e.tenant_id AND ot.id = e.plan_item_id JOIN public.catalog_versions ov ON ov.tenant_id = ot.tenant_id AND ov.id = ot.catalog_version_id
             WHERE l.tenant_id = v.tenant_id AND o.id <> v.id AND o.checked_in_at < v.checked_in_at AND o.patient_id = ANY (v_people) AND ov.item_id = cv.item_id AND l.branch_id = v.branch_id
               AND NOT EXISTS (SELECT 1 FROM public.treatment_device_lines n WHERE n.tenant_id = l.tenant_id AND n.corrects = l.id)
             ORDER BY l.device_id, e.started_at DESC, l.recorded_at DESC) q), '[]'::jsonb)))
      FROM public.plan_items t JOIN public.care_plans c ON c.tenant_id = t.tenant_id AND c.id = t.plan_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
     WHERE t.tenant_id = v.tenant_id AND (t.removed_at IS NULL AND c.state = 'active' AND c.patient_id = ANY (v_people)
           OR EXISTS (SELECT 1 FROM public.treatment_executions e WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id AND e.plan_item_id = t.id))), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- safety_kit_state: 0317 body; a clinic with injections, threads or laser is told that the kit was never checked (C10). It warns, it never blocks.
CREATE OR REPLACE FUNCTION public.safety_kit_state(p_tenant uuid, p_branch uuid, p_today date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.logbook_entries;
  d public.logbook_entries;
  v text[] := '{}';
BEGIN
  SELECT * INTO c FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'check'
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY e.performed_on DESC, public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('checked', false, 'problems', CASE WHEN EXISTS (SELECT 1 FROM public.catalog_versions x WHERE x.tenant_id = p_tenant AND x.state = 'active'
      AND x.category IN ('filler','toxin','threads','injection','infusion','laser_ablative','laser_non_ablative')) THEN '["never"]'::jsonb ELSE '[]'::jsonb END);
  END IF;
  IF (c.performed_on + interval '1 month')::date < p_today THEN v := v || 'late'::text; END IF;
  IF NOT c.kit_complete THEN v := v || 'incomplete'::text; END IF;
  IF NOT c.kit_sealed THEN v := v || 'seal_broken'::text; END IF;
  IF c.nearest_expiry < p_today THEN v := v || 'expired'::text; END IF;
  IF EXISTS (SELECT 1 FROM public.logbook_entries o WHERE o.tenant_id = p_tenant AND o.branch_id = p_branch AND o.kind = 'emergency_kit' AND o.kit_event = 'opened' AND o.performed_on >= c.performed_on
               AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = o.tenant_id AND n.corrects = o.id)
               AND (o.performed_on, public.logbook_first_at(o.tenant_id, o.id)) > (c.performed_on, public.logbook_first_at(c.tenant_id, c.id))) THEN v := v || 'opened'::text; END IF;
  SELECT * INTO d FROM public.logbook_entries e WHERE e.tenant_id = p_tenant AND e.branch_id = p_branch AND e.kind = 'emergency_kit' AND e.kit_event = 'decision' AND e.performed_on = p_today
     AND NOT EXISTS (SELECT 1 FROM public.logbook_entries n WHERE n.tenant_id = e.tenant_id AND n.corrects = e.id) ORDER BY public.logbook_first_at(e.tenant_id, e.id) DESC, e.id DESC LIMIT 1;
  RETURN jsonb_strip_nulls(jsonb_build_object('checked', true, 'check_id', c.id, 'checked_on', c.performed_on, 'due_on', (c.performed_on + interval '1 month')::date, 'nearest_expiry', c.nearest_expiry,
    'problems', to_jsonb(v), 'decision', CASE WHEN d.id IS NOT NULL THEN jsonb_build_object('continue', d.kit_continue, 'note', d.note,
      'name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.recorded_by)) END));
END
$$;
