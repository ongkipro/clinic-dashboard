-- 0377_patient_sources: x-b-growth
-- "Tahu klinik dari mana?": where a new patient heard of the clinic, optional, corrected with history (a second answer supersedes the first). When nobody wrote
-- it down, the lead the patient came from says it, then the channel of the link of an online first booking. growth_counts: new patients per source (the same new
-- patients as K10) and one funnel per campaign with its sales; totals only. Expand only.
-- Rollback: the older image never records a source and never reads one.
CREATE TABLE "patient_sources" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"patient_id" uuid NOT NULL,
	"source" text NOT NULL,
	"lead_id" uuid,
	"state" text DEFAULT 'active' NOT NULL,
	"superseded_at" timestamp with time zone,
	"recorded_by" uuid NOT NULL,
	"recorded_as" text NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"command_key" text NOT NULL,
	CONSTRAINT "patient_sources_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "patient_sources_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "patient_sources_check" CHECK ("patient_sources"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "patient_sources"."source" in ('whatsapp','walk_in','phone','instagram','tiktok','google','website','referral','ads','other')
      and "patient_sources"."recorded_as" in ('fo_cashier','central_cs')
      and "patient_sources"."state" in ('active','superseded') and (("patient_sources"."state" = 'superseded') = ("patient_sources"."superseded_at" is not null)))
);--> statement-breakpoint

ALTER TABLE "patient_sources" ADD CONSTRAINT "patient_sources_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "patient_sources" ADD CONSTRAINT "patient_sources_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "patient_sources" ADD CONSTRAINT "patient_sources_patient_fk" FOREIGN KEY ("tenant_id","patient_id") REFERENCES "public"."patients"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "patient_sources" ADD CONSTRAINT "patient_sources_lead_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

ALTER TABLE "patient_sources" ADD CONSTRAINT "patient_sources_recorded_by_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

CREATE UNIQUE INDEX "patient_sources_one_patient" ON "patient_sources" USING btree ("tenant_id","patient_id") WHERE "patient_sources"."state" = 'active';--> statement-breakpoint

CREATE FUNCTION public.patient_sources_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'patient sources are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'active' THEN
      RAISE EXCEPTION 'a patient source is recorded active' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - 'state' - 'superseded_at') IS DISTINCT FROM (to_jsonb(OLD) - 'state' - 'superseded_at')
     OR NOT (OLD.state = 'active' AND NEW.state = 'superseded' AND NEW.superseded_at IS NOT NULL) THEN
    RAISE EXCEPTION 'a patient source keeps what was recorded; only active → superseded' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.patient_sources_guard() FROM PUBLIC;--> statement-breakpoint

CREATE TRIGGER patient_sources_guard BEFORE INSERT OR UPDATE OR DELETE ON public.patient_sources FOR EACH ROW EXECUTE FUNCTION public.patient_sources_guard();--> statement-breakpoint

ALTER TABLE public.patient_sources ENABLE ALWAYS TRIGGER patient_sources_guard;--> statement-breakpoint

CREATE TRIGGER patient_sources_no_truncate BEFORE TRUNCATE ON public.patient_sources FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint

ALTER TABLE public.patient_sources ENABLE ALWAYS TRIGGER patient_sources_no_truncate;--> statement-breakpoint

ALTER TABLE public.patient_sources ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY patient_sources_read ON public.patient_sources FOR SELECT TO clinic_app
  USING (tenant_id = public.app_tenant_id() AND public.stock_member_now(tenant_id) AND public.app_role_in(ARRAY['owner','manager','fo_cashier','central_cs']));--> statement-breakpoint

GRANT SELECT (id, tenant_id, branch_id, patient_id, source, lead_id, state, superseded_at, recorded_by, recorded_as, recorded_at, command_key) ON public.patient_sources TO clinic_app;--> statement-breakpoint

CREATE POLICY patient_sources_operator_read ON public.patient_sources FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.patient_sources', tenant_id, id));--> statement-breakpoint

GRANT SELECT (id, tenant_id, branch_id, patient_id, source, lead_id, state, superseded_at, recorded_by, recorded_as, recorded_at, command_key) ON public.patient_sources TO clinic_operator;--> statement-breakpoint

INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.patient_sources', 'tenant-ledger', 'crm', '{owner,manager,fo_cashier,central_cs}', 'patient_source_record (src/modules/crm/sources)', 'tenant-wide (the branch only says where it was written down)');--> statement-breakpoint

INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.patient_sources', 'personal');--> statement-breakpoint

CREATE FUNCTION public.patient_source_now(p_tenant uuid, p_patient uuid, OUT source text, OUT basis text)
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
      WHERE l.created_at <= coalesce((SELECT min(v.checked_in_at) FROM public.visits v WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (c.ids)), 'infinity') ORDER BY l.created_at, l.id LIMIT 1)
    UNION ALL
    (SELECT CASE f.source WHEN 'situs-instagram' THEN 'instagram' WHEN 'situs-tiktok' THEN 'tiktok' WHEN 'situs-google' THEN 'google' WHEN 'situs-iklan' THEN 'ads' ELSE 'website' END, 'booking', 3
       FROM (SELECT ap.channel, ap.source FROM c JOIN public.appointments ap ON ap.tenant_id = p_tenant AND ap.patient_id = ANY (c.ids) ORDER BY ap.created_at, ap.id LIMIT 1) f
      WHERE f.channel = 'online' AND f.source LIKE 'situs%')) x
   ORDER BY x.o LIMIT 1
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.patient_source_now(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.patient_source_record(p_key text, p jsonb) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  r public.patient_sources;
  v_patient uuid;
  v_source text;
  v_id uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not record a patient source' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('new_booking') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: patient sources are not available now' USING ERRCODE = '42501';
  END IF;
  SELECT x.id INTO v_id FROM public.patient_sources x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'patient_id' - 'lead_id' - 'source' <> '{}'::jsonb OR p ->> 'patient_id' IS NULL
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p - 'source') e WHERE e.value IS NOT NULL AND e.value !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$')
     OR (p ->> 'source') NOT IN ('whatsapp','walk_in','phone','instagram','tiktok','google','website','referral','ads','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_source' USING ERRCODE = '22023';
  END IF;
  v_source := p ->> 'source';
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'patient_id')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ->> 'lead_id' IS NOT NULL THEN -- the lead the form was filled from; only CS Pusat registers from a lead
    PERFORM 1 FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = (p ->> 'lead_id')::uuid AND a.role = 'central_cs' AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, (p ->> 'patient_id')::uuid);
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = v_patient FOR UPDATE;
  SELECT * INTO r FROM public.patient_sources x WHERE x.tenant_id = a.tenant_id AND x.patient_id = v_patient AND x.state = 'active';
  IF r.id IS NOT NULL THEN
    IF r.source = v_source THEN
      RETURN r.id;
    END IF;
    UPDATE public.patient_sources SET state = 'superseded', superseded_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND id = r.id;
  END IF;
  IF v_source IS NULL THEN
    IF r.id IS NOT NULL THEN
      PERFORM public.audit_append('settings_change', 'patient_source', r.id, 'success', 'patient_source_removed');
    END IF;
    RETURN r.id;
  END IF;
  INSERT INTO public.patient_sources (tenant_id, branch_id, patient_id, source, lead_id, recorded_by, recorded_as, command_key)
  VALUES (a.tenant_id, a.branch_id, v_patient, v_source, (p ->> 'lead_id')::uuid, a.staff_id, a.role, p_key) RETURNING id INTO v_id;
  PERFORM public.audit_append('settings_change', 'patient_source', v_id, 'success', 'patient_source_recorded');
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE FUNCTION public.patient_source_of(p_patient uuid) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  v_patient uuid;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read a patient source' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object('source', (SELECT n.source FROM public.patient_source_now(a.tenant_id, v_patient) n), 'basis', (SELECT n.basis FROM public.patient_source_now(a.tenant_id, v_patient) n),
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('source', s.source, 'by', st.display_name, 'at', s.recorded_at, 'until', s.superseded_at) ORDER BY s.recorded_at DESC, s.id DESC)
                           FROM public.patient_sources s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.recorded_by
                          WHERE s.tenant_id = a.tenant_id AND s.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;--> statement-breakpoint

CREATE FUNCTION public.growth_counts(p_from date, p_to date, p_branch uuid DEFAULT NULL) RETURNS jsonb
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
                WHERE y.tenant_id = a.tenant_id AND y.checked_in_at >= v_lo AND y.checked_in_at < v_hi),
       f AS (SELECT p.cp, v.branch_id, public.tax_local_date(a.tenant_id, v.checked_in_at, v.branch_id) AS day FROM p CROSS JOIN LATERAL (
               SELECT x.branch_id, x.checked_in_at FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (public.patient_cluster(a.tenant_id, p.cp)) ORDER BY x.checked_in_at, x.id LIMIT 1) v),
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

REVOKE ALL ON FUNCTION public.patient_source_record(text, jsonb) FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION public.patient_source_record(text, jsonb) TO clinic_app;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.patient_source_of(uuid) FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION public.patient_source_of(uuid) TO clinic_app;--> statement-breakpoint

REVOKE ALL ON FUNCTION public.growth_counts(date, date, uuid) FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION public.growth_counts(date, date, uuid) TO clinic_app;
