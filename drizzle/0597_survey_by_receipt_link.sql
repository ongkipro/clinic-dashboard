-- 0597_survey_by_receipt_link: rgrowth (AU-growth-vendor-10, PR-78, DEC-110, DEC-160)
-- The patient answers the one question 1 to 5 herself, by the link or QR on her receipt. One link per visit, one answer per visit (surveys_visit_key), whoever
-- was first: the patient or the manager. The page behind the link says clinic and branch, never a name, a treatment or an amount.
-- The word in the address is kept as it is (not a hash): the same receipt is printed again. It opens nothing but this one question, ends after 30 days, and
-- only a reader of the cashier gets it, through survey_link.
CREATE TABLE "survey_links" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "survey_links_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "survey_links_visit_key" UNIQUE("tenant_id","visit_id"),
	CONSTRAINT "survey_links_token_key" UNIQUE("token"),
	CONSTRAINT "survey_links_check" CHECK ("survey_links"."token" ~ '^[0-9a-f]{32}$' and "survey_links"."expires_at" > "survey_links"."created_at")
);
--> statement-breakpoint
ALTER TABLE "survey_links" ADD CONSTRAINT "survey_links_visit_fk" FOREIGN KEY ("tenant_id","branch_id","visit_id") REFERENCES "public"."visits"("tenant_id","branch_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "survey_links" ADD CONSTRAINT "survey_links_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.survey_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.survey_links FROM PUBLIC;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.survey_links', 'tenant-shared', 'crm', '{}', 'survey_link (src/modules/crm/surveys)', 'the visit branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.survey_links', 'never');--> statement-breakpoint

-- An answer of the patient has no staff member behind it.
ALTER TABLE "surveys" ALTER COLUMN "recorded_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "surveys" DROP CONSTRAINT "surveys_check";--> statement-breakpoint
ALTER TABLE "surveys" ADD CONSTRAINT "surveys_check" CHECK ("surveys"."score" between 1 and 5 and (not "surveys"."review_eligible" or "surveys"."score" >= 4)
      and (("surveys"."followup_id" is not null) = ("surveys"."score" <= 2))
      and "surveys"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "surveys"."recorded_as" in ('owner','central_cs','manager','patient') and (("surveys"."recorded_by" is null) = ("surveys"."recorded_as" = 'patient')));--> statement-breakpoint

-- The survey row and, for 1 or 2, the task of the branch manager: one way for a score the manager writes down and one the patient gives (body of survey_record, 0243).
CREATE FUNCTION public.survey_write(p_tenant uuid, v public.visits, p_score integer, p_key text, p_by uuid, p_as text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_id uuid := public.uuid_generate_v7();
  v_patient uuid := public.patient_canonical(p_tenant, v.patient_id);
  v_mgr uuid;
  v_fu uuid;
BEGIN
  IF p_score <= 2 THEN
    -- the visit branch's first active manager (by staff id); unassigned when none (the branch manager still reads and works it)
    SELECT sb.staff_id INTO v_mgr FROM public.staff_branches sb
      JOIN public.staff st ON st.tenant_id = sb.tenant_id AND st.id = sb.staff_id
      JOIN public.memberships m ON m.tenant_id = st.tenant_id AND m.id = st.membership_id
     WHERE sb.tenant_id = p_tenant AND sb.branch_id = v.branch_id AND sb.role = 'manager'
       AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now)
     ORDER BY sb.staff_id LIMIT 1;
    PERFORM public.followup_create(p_tenant, v.branch_id, v_patient, 'survey_low', 'survey', v_id, 'low', 'cs', v_mgr,
                                   public.followup_branch_today(p_tenant, v.branch_id, v_now), v_now);
    SELECT f.id INTO v_fu FROM public.followups f
     WHERE f.tenant_id = p_tenant AND f.rule_code = 'survey_low' AND f.source_id = v_id AND f.step = 'low';
  END IF;
  INSERT INTO public.surveys (id, tenant_id, branch_id, visit_id, patient_id, score, review_eligible, followup_id, command_key, recorded_by, recorded_as, recorded_at)
  VALUES (v_id, p_tenant, v.branch_id, v.id, v_patient, p_score, false, v_fu, p_key, p_by, p_as, v_now);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.survey_write(uuid, public.visits, integer, text, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Body of 0243; only the writing at the end moved to survey_write.
CREATE OR REPLACE FUNCTION public.survey_record(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  s public.surveys;
  v_id uuid;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('owner','central_cs','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record surveys' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('care_message') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED' USING ERRCODE = '42501';
  END IF;
  -- visit_id must be a UUID string (review r1 P2: a malformed id answers ERR_INVALID_INPUT, never a raw cast error)
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'visit_id' - 'score' <> '{}'::jsonb OR jsonb_typeof(p -> 'score') IS DISTINCT FROM 'number'
     OR (p ->> 'score') !~ '^[1-5]$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$'
     OR jsonb_typeof(p -> 'visit_id') IS DISTINCT FROM 'string'
     OR (p ->> 'visit_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: survey' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO s FROM public.surveys x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF s.id IS NOT NULL THEN
    -- a replay answers the first survey only to a caller who may still record on that survey's branch (review r1 P1): the same
    -- not-found as for a visit outside the caller's branches, so the replay never confirms a survey the caller cannot see
    IF a.role = 'manager' AND NOT public.app_branch_allowed(s.branch_id) OR a.branch_id IS NOT NULL AND s.branch_id <> a.branch_id THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
    END IF;
    RETURN s.id;  -- replay of the same key
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'visit_id')::uuid;
  IF v.id IS NULL OR a.role = 'manager' AND NOT public.app_branch_allowed(v.branch_id) OR a.branch_id IS NOT NULL AND v.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF v.closed_at IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: visit_open' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.surveys x WHERE x.tenant_id = a.tenant_id AND x.visit_id = v.id) THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: visit_surveyed' USING ERRCODE = '23505';
  END IF;
  v_id := public.survey_write(a.tenant_id, v, (p ->> 'score')::integer, p_key, a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'survey', v_id, 'success', 'survey_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.survey_record(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.survey_record(text, jsonb) TO clinic_app;--> statement-breakpoint

-- The word of the address for a receipt; made at the first look, the same one after. Null: no visit behind the receipt, a trial or cancelled receipt, answered,
-- over, a stopped clinic, or an auditor asks (she changes nothing).
CREATE FUNCTION public.survey_link(p_receipt uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL::uuid);
  v public.visits;
  v_token text;
BEGIN
  SELECT vs.* INTO v FROM public.receipts r JOIN public.invoices i ON i.tenant_id = r.tenant_id AND i.id = r.invoice_id
    JOIN public.visits vs ON vs.tenant_id = i.tenant_id AND vs.id = i.visit_id
   WHERE r.tenant_id = a.tenant_id AND r.id = p_receipt AND (a.branch_id IS NULL OR r.branch_id = a.branch_id) AND NOT r.is_simulated
     AND NOT EXISTS (SELECT 1 FROM public.payment_cancellations c WHERE c.tenant_id = r.tenant_id AND c.receipt_id = r.id AND c.state = 'approved');
  IF v.id IS NULL OR a.role = 'auditor' OR NOT public.tenant_capability('care_message') OR v.checked_in_at < clock_timestamp() - interval '30 days'
     OR EXISTS (SELECT 1 FROM public.surveys s WHERE s.tenant_id = v.tenant_id AND s.visit_id = v.id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.survey_links (tenant_id, branch_id, visit_id, token, expires_at)
  VALUES (v.tenant_id, v.branch_id, v.id, replace(gen_random_uuid()::text, '-', ''), clock_timestamp() + interval '30 days') ON CONFLICT (tenant_id, visit_id) DO NOTHING;
  SELECT l.token INTO v_token FROM public.survey_links l WHERE l.tenant_id = v.tenant_id AND l.visit_id = v.id AND l.expires_at > clock_timestamp();
  RETURN v_token;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.survey_link(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.survey_link(uuid) TO clinic_app;--> statement-breakpoint

-- The page behind the link, and with a score the answer. Unbound: the link names the clinic. States: not_found, over, early (the treatment is still to come),
-- open, answered. A second press, or one after the manager's entry, changes nothing and reads 'answered'.
CREATE FUNCTION public.survey_page(p_token text, p_score integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  l public.survey_links;
  v public.visits;
  v_state text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the survey page is unbound' USING ERRCODE = '42501';
  END IF;
  IF p_score IS NOT NULL AND p_score NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: score' USING ERRCODE = '22023';
  END IF;
  SELECT x.* INTO l FROM public.survey_links x JOIN public.tenants_registry tr ON tr.id = x.tenant_id AND tr.lifecycle_state IN ('onboarding','live','suspended') WHERE x.token = p_token;
  IF l.id IS NULL THEN
    RETURN jsonb_build_object('state', 'not_found');
  END IF;
  IF p_score IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || l.tenant_id::text, 0));
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = l.tenant_id AND x.id = l.visit_id;
  v_state := CASE WHEN EXISTS (SELECT 1 FROM public.surveys s WHERE s.tenant_id = l.tenant_id AND s.visit_id = l.visit_id) THEN 'answered'
                  WHEN l.expires_at <= clock_timestamp() THEN 'over'
                  WHEN v.closed_at IS NULL AND NOT (v.doctor IN ('done','not_needed') AND v.treatment IN ('done','not_needed')) THEN 'early'
                  ELSE 'open' END;
  IF p_score IS NOT NULL AND v_state = 'open' THEN
    PERFORM set_config('app.tenant_id', l.tenant_id::text, true);
    IF NOT public.tenant_capability('care_message') THEN
      RAISE EXCEPTION 'ERR_TENANT_SUSPENDED' USING ERRCODE = '42501';
    END IF;
    PERFORM public.real_patient_gate_assert(l.tenant_id);
    PERFORM public.survey_write(l.tenant_id, v, p_score, 'patient:' || l.id::text, NULL, 'patient');
    PERFORM set_config('app.tenant_id', '', true);
    v_state := 'answered';
  END IF;
  RETURN jsonb_build_object('state', v_state, 'clinic_name', public.clinic_brand(l.tenant_id),
    'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id), 'accent', public.followup_setting(l.tenant_id, 'SET-1', clock_timestamp()) ->> 'aksen',
    'contact', (SELECT b.whatsapp_number FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.whatsapp_number IS NOT NULL ORDER BY (b.id = l.branch_id) DESC, b.created_at, b.id LIMIT 1));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.survey_page(text, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.survey_page(text, integer) TO clinic_app;
