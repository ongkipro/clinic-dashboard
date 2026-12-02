-- HYG-AUDIT-2 lane r3-settings (DEC-138). Settings registry, SET-47 consent validity, stock disposal.

-- DEC-138 (1): clinical signing is TOTP step-up only in Release 1; SET-35 keeps only the non-FO session limit.
-- setting_defs is the platform registry seeded from src/modules/settings/registry.ts (tests/settings keep them equal).
-- History is untouched: an earlier SET-35 version that still carries `tanda_tangan` stays as written (append-only);
-- the editor reads only `batas_sesi`, and every new version must fit the new spec.
UPDATE public.setting_defs
   SET label = 'Batas waktu sesi perangkat non-FO',
       spec = '{"t":"obj","f":[{"k":"batas_sesi","l":"Batas waktu sesi","s":{"t":"int","min":5,"max":60,"unit":"menit"}}]}'::jsonb,
       default_value = '{"batas_sesi":15}'::jsonb
 WHERE key = 'SET-35';--> statement-breakpoint
DO $$
BEGIN
  IF (SELECT public.setting_value_ok(spec, default_value) FROM public.setting_defs WHERE key = 'SET-35') IS NOT TRUE THEN
    RAISE EXCEPTION 'SET-35 default does not fit its bounds';
  END IF;
END
$$;--> statement-breakpoint

-- DEC-138 (2) / audit F2-03: SET-47 "masa berlaku persetujuan tindakan" is enforced where the consent state is decided.
-- Re-created from 0073 (only definition). A plan's active consent older than the SET-47 window counts as 'outdated', so
-- every caller that requires 'active' (treatment_item_blockers -> consent_mismatch, treatment_start, the request and
-- addition gates, consent pages) refuses it until a new consent is captured. The window is the tenant's SET-47 value in
-- force when the consent was captured (DATA-6 snapshot: a later change never re-dates an earlier consent), else the
-- registry default. Still SECURITY INVOKER, called only from definers (no grant), reads by p_tenant like before.
CREATE OR REPLACE FUNCTION public.consent_state(p_tenant uuid, p_plan uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN k.id IS NULL THEN 'none'
              WHEN k.captured_at + make_interval(days => coalesce(
                     (SELECT (v.value)::int FROM public.setting_versions v
                       WHERE v.tenant_id = p_tenant AND v.key = 'SET-47' AND v.state = 'active' AND v.branch_id IS NULL
                         AND v.effective_from <= k.captured_at
                       ORDER BY v.effective_from DESC, v.id DESC LIMIT 1),
                     (public.setting_default('SET-47'))::int)) <= now() THEN 'outdated'
              WHEN EXISTS (
                WITH plan AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                                FROM public.plan_items WHERE tenant_id = p_tenant AND plan_id = p_plan AND removed_at IS NULL GROUP BY 1, 2, 3),
                     cons AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                                FROM public.procedure_consent_items WHERE tenant_id = k.tenant_id AND consent_id = k.id GROUP BY 1, 2, 3)
                SELECT 1 FROM plan LEFT JOIN cons USING (stage, ver, unit)
                 WHERE cons.ver IS NULL OR plan.qty > cons.qty OR coalesce(plan.dose, 0) > coalesce(cons.dose, 0)) THEN 'outdated'
              ELSE 'active' END
    FROM (SELECT p_tenant AS t) s
    LEFT JOIN public.procedure_consents k ON k.tenant_id = p_tenant AND k.plan_id = p_plan AND k.state = 'active'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.consent_state(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- treatment_start_check (re-created from 0073, its only definition) is the consent module's gate and is called by
-- treatment_start (0089); it compares the consent inline, so it also asks consent_state for the SET-47 window.
-- Body otherwise unchanged: same role gate, branch check, SECURITY DEFINER, search_path, audit row and grants.
CREATE OR REPLACE FUNCTION public.treatment_start_check(p_visit uuid, p_items uuid[], p_performer uuid, p_supervisor uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v public.visits;
  e public.examinations;
  v_plan uuid;
  k public.procedure_consents;
  b text[] := '{}';
  v_mode text;
  t public.plan_items;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role IN ('doctor','nurse','therapist','facility_head','records_officer') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not check treatment start' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = p_visit;
  IF NOT FOUND OR v.branch_id IS DISTINCT FROM a.branch_id OR NOT public.app_branch_allowed(v.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_items IS NULL OR cardinality(p_items) = 0 OR p_performer IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: start_check' USING ERRCODE = '22023';
  END IF;
  -- The requested items: of one active plan of the visit's patient cluster.
  SELECT min(c.id::text)::uuid INTO v_plan FROM public.plan_items x JOIN public.care_plans c ON c.tenant_id = x.tenant_id AND c.id = x.plan_id
   WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
  HAVING count(DISTINCT c.id) = 1 AND count(*) = cardinality(p_items);
  IF v_plan IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: plan items not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO e FROM public.examinations x WHERE x.tenant_id = v.tenant_id AND x.visit_id = v.id;
  IF e.id IS NULL OR e.state <> 'signed' THEN
    b := b || 'examination_unsigned'::text;
  END IF;
  IF NOT public.credential_valid(p_performer, v.branch_id, clock_timestamp()) THEN
    b := b || CASE WHEN public.consent_credential_lapsed(v.tenant_id, p_performer, v.branch_id) THEN 'credential_expired' ELSE 'credential_missing' END;
  END IF;
  FOR t IN SELECT * FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) ORDER BY x.stage, x.id LOOP
    v_mode := public.consent_mode(v.tenant_id, v.branch_id, p_performer, t.catalog_version_id);
    IF v_mode IN ('none','assists')
       OR v_mode = 'supervised' AND NOT (p_supervisor IS NOT NULL AND p_supervisor <> p_performer
                                         AND public.consent_staff_role(v.tenant_id, p_supervisor, v.branch_id, 'doctor')
                                         AND public.credential_valid(p_supervisor, v.branch_id, clock_timestamp())) THEN
      IF NOT 'not_eligible' = ANY (b) THEN b := b || 'not_eligible'::text; END IF;
    END IF;
    IF NOT 'contraindication_unresolved' = ANY (b) AND (
         EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'blocked')
         OR EXISTS (SELECT 1 FROM public.catalog_versions cv WHERE cv.tenant_id = v.tenant_id AND cv.id = t.catalog_version_id AND NULLIF(btrim(cv.contraindications), '') IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM public.contraindication_reviews r WHERE r.tenant_id = v.tenant_id AND r.examination_id = e.id AND r.plan_item_id = t.id AND r.decision = 'cleared')) THEN
      b := b || 'contraindication_unresolved'::text;
    END IF;
  END LOOP;
  -- Consent (PR-11, CLIN-022): the active consent covers the plan's active items per (stage, version, unit). A dose
  -- where none was consented is a group of another unit (dose_unit is set exactly when a dose is), so it has no match.
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = v.tenant_id AND x.plan_id = v_plan AND x.state = 'active';
  IF k.id IS NULL THEN
    b := b || 'consent_missing'::text;
  ELSIF EXISTS (SELECT 1 FROM public.plan_items x WHERE x.tenant_id = v.tenant_id AND x.id = ANY (p_items) AND x.removed_at IS NOT NULL)
     -- 0147 (SET-47): a consent past its validity window no longer covers the plan.
     OR public.consent_state(v.tenant_id, v_plan) <> 'active'
     OR EXISTS (
       WITH plan AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                       FROM public.plan_items WHERE tenant_id = v.tenant_id AND plan_id = v_plan AND removed_at IS NULL GROUP BY 1, 2, 3),
            cons AS (SELECT stage, catalog_version_id AS ver, coalesce(dose_unit, '') AS unit, sum(qty) AS qty, sum(dose_micro) AS dose
                       FROM public.procedure_consent_items WHERE tenant_id = k.tenant_id AND consent_id = k.id GROUP BY 1, 2, 3)
       SELECT 1 FROM plan LEFT JOIN cons USING (stage, ver, unit)
        WHERE cons.ver IS NULL OR plan.qty > cons.qty OR coalesce(plan.dose, 0) > coalesce(cons.dose, 0)) THEN
    b := b || 'consent_mismatch'::text;
  END IF;
  PERFORM public.audit_append('clinical_read', 'visit', v.id, 'success', 'treatment_start_checked');
  RETURN jsonb_build_object('ok', cardinality(b) = 0, 'blockers', to_jsonb(b), 'plan_id', v_plan, 'consent_id', k.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.treatment_start_check(uuid, uuid[], uuid, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.treatment_start_check(uuid, uuid[], uuid, uuid) TO clinic_app;--> statement-breakpoint

-- C-28 (r3-settings, import fork): let the Owner create the tenant data key at the first import staging
-- (a tenant with no registered patient yet has no DEK). Body identical to 0057 except the role list.
CREATE OR REPLACE FUNCTION public.tenant_data_key_ensure(p_wrapped text) RETURNS TABLE (version integer, wrapped text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['fo_cashier','central_cs','owner']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not create tenant data keys' USING ERRCODE = '42501';
  END IF;
  BEGIN
    INSERT INTO public.tenant_data_keys (tenant_id, version, wrapped, is_current) VALUES (a.tenant_id, 1, p_wrapped, true)
      ON CONFLICT DO NOTHING;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: malformed wrapped key' USING ERRCODE = '22023';
  END;
  RETURN QUERY SELECT k.version, k.wrapped FROM public.tenant_data_keys k WHERE k.tenant_id = a.tenant_id AND k.is_current;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.tenant_data_key_ensure(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.tenant_data_key_ensure(text) TO clinic_app;--> statement-breakpoint

-- BEGIN stock (E2-04)
-- E2-04 (19 §2.9 Pemusnahan, CD-21, SET-43, PR-46): the pharmacy disposal writer. No writer existed (the `disposal`
-- approval type of 0022 had no producer; T-062 left it a flagged gap). One row per disposal of one unfit batch,
-- append-only (state moves once, never deleted). The pharmacist records it with a witness (another active staff
-- member of the branch); `waste` movements (source_kind stock_disposal) leave the batch's holdings, valued by the
-- moving-average trigger (0080). CD-21 second approval (vial item, a non-expiry cause, ≥ SET-43 per event or per
-- month) and owner approval (≥ SET-43 musnah_owner) go through one `disposal` approval; the decision posts the
-- movements (as stock_count_sync). Fixed types not modelled yet: injectables and narcotics (no item flag exists).
CREATE TABLE "stock_disposals" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" numeric NOT NULL,
	"value_rupiah" bigint NOT NULL,
	"cause" text NOT NULL,
	"reason" text NOT NULL,
	"witness_id" uuid NOT NULL,
	"level" text NOT NULL,
	"state" text NOT NULL,
	"approval_id" uuid,
	"command_key" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_as" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "stock_disposals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "stock_disposals_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "stock_disposals_check" CHECK ("quantity" > 0 and "quantity" <= 1000000000 and scale("quantity") <= 4
      and "value_rupiah" between 0 and 1000000000000000
      and "cause" in ('expired','recalled','quarantined','temperature_excursion')
      and length(btrim("reason")) between 3 and 500 and "witness_id" <> "requested_by"
      and "level" in ('none','second','owner') and "state" in ('posted','pending_approval','rejected','cancelled')
      and ("level" = 'none') = ("approval_id" is null) and ("level" <> 'none' or "state" = 'posted')
      and ("state" = 'pending_approval') = ("closed_at" is null)
      and "command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$' and "requested_as" = 'pharmacist')
);--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."stock_items"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."stock_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_witness_fk" FOREIGN KEY ("tenant_id","witness_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_by_fk" FOREIGN KEY ("tenant_id","requested_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_disposals" ADD CONSTRAINT "stock_disposals_approval_fk" FOREIGN KEY ("tenant_id","approval_id") REFERENCES "public"."approvals"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_disposals_branch_idx" ON "stock_disposals" USING btree ("tenant_id","branch_id","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_disposals_approval_key" ON "stock_disposals" USING btree ("tenant_id","approval_id") WHERE "approval_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.stock_disposals ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY stock_disposals_read ON public.stock_disposals FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.stock_readable(tenant_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.stock_disposals TO clinic_app;--> statement-breakpoint
CREATE POLICY stock_disposals_operator_read ON public.stock_disposals FOR SELECT TO clinic_operator
  USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.stock_disposals', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.stock_disposals TO clinic_operator;--> statement-breakpoint
CREATE TRIGGER stock_disposals_no_truncate BEFORE TRUNCATE ON public.stock_disposals FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.stock_disposals ENABLE ALWAYS TRIGGER stock_disposals_no_truncate;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.stock_disposals', 'branch-scoped', 'inventory', '{owner,admin_pusat,finance,purchasing,auditor,manager,pharmacist}', 'stock_dispose / stock_disposal_sync (src/modules/inventory)', 'the batch''s branch');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.stock_disposals', 'personal');--> statement-breakpoint

-- Guard (second line; clinic_app holds SELECT only): never deleted; a new row is posted (no approval) or pending; later only
-- pending_approval → posted | rejected | cancelled, with closed_at, nothing else changing.
CREATE FUNCTION public.stock_disposals_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock disposals are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.state NOT IN ('posted','pending_approval') THEN
    RAISE EXCEPTION 'a stock disposal starts posted or pending' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND NOT (OLD.state = 'pending_approval' AND NEW.state IN ('posted','rejected','cancelled')
       AND (to_jsonb(NEW) - 'state' - 'closed_at') = (to_jsonb(OLD) - 'state' - 'closed_at')) THEN
    RAISE EXCEPTION 'a stock disposal only leaves pending_approval once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposals_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER stock_disposals_guard BEFORE INSERT OR UPDATE OR DELETE ON public.stock_disposals FOR EACH ROW EXECUTE FUNCTION public.stock_disposals_guard();--> statement-breakpoint
ALTER TABLE public.stock_disposals ENABLE ALWAYS TRIGGER stock_disposals_guard;--> statement-breakpoint

-- Post (internal): `waste` movements from the batch's holdings of its branch, the default gudang first, then the other
-- depots by id; refuses when the holdings no longer cover the quantity. Emits StockDisposed (ids only).
CREATE FUNCTION public.stock_disposal_post(d public.stock_disposals, p_by uuid, p_as text) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_left numeric := d.quantity;
  v_take numeric;
  h record;
BEGIN
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.id = d.batch_id FOR UPDATE;
  FOR h IN SELECT x.depot_id, x.quantity FROM public.batch_holdings x
            WHERE x.tenant_id = d.tenant_id AND x.batch_id = d.batch_id AND x.branch_id = d.branch_id AND x.quantity > 0
            ORDER BY (x.depot_id = public.depot_default(d.tenant_id, d.branch_id)) DESC, x.depot_id FOR UPDATE LOOP
    EXIT WHEN v_left <= 0;
    v_take := least(h.quantity, v_left);
    PERFORM public.stock_move_depot(d.tenant_id, d.batch_id, h.depot_id, 'waste', -v_take, d.reason, 'stock_disposal', d.id, p_by, p_as, NULL);
    v_left := v_left - v_take;
  END LOOP;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: the batch no longer holds the quantity' USING ERRCODE = 'P0422';
  END IF;
  PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, 'StockDisposed', 'stock_disposal', d.id, jsonb_build_object('disposal_id', d.id, 'batch_id', d.batch_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_post(public.stock_disposals, uuid, text) FROM PUBLIC;--> statement-breakpoint

-- Record a disposal (pharmacist at the active branch): an unfit batch of the branch, quantity ≤ its stock, reason, a
-- witness who is another active staff member of the branch (or a tenant-wide role). The approval level from CD-21 /
-- SET-43 on the estimate at moving-average cost (stock_costs.last_unit_cost); no approval → posted now, else one
-- `disposal` approval and state pending_approval. One pending disposal per batch. Returns {id, state, level}.
CREATE FUNCTION public.stock_dispose(p_key text, p_batch uuid, p_quantity numeric, p_witness uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist'], 'operations', NULL);
  b public.stock_batches;
  d public.stock_disposals;
  t jsonb := public.setting_value_at('SET-43', NULL, clock_timestamp());
  v_cause text;
  v_value bigint;
  v_month bigint;
  v_vial boolean;
  v_level text;
  v_id uuid := public.uuid_generate_v7();
  v_approval uuid;
  v_today date;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_quantity IS NULL OR NOT (p_quantity > 0 AND p_quantity <= 1000000000 AND scale(p_quantity) <= 4)
     OR length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: disposal' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM public.stock_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF NOT FOUND OR b.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  v_cause := public.stock_unfit_reason(b);
  IF v_cause IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the batch is fit' USING ERRCODE = '22023';
  END IF;
  IF p_quantity > b.quantity THEN
    RAISE EXCEPTION 'ERR_STOCK_INSUFFICIENT: more than the batch holds' USING ERRCODE = 'P0422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stock_disposals x WHERE x.tenant_id = a.tenant_id AND x.batch_id = b.id AND x.state = 'pending_approval') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: a disposal of this batch is waiting for approval' USING ERRCODE = '55000';
  END IF;
  IF p_witness IS NULL OR p_witness = a.staff_id THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness is the requester' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
        WHERE s.tenant_id = a.tenant_id AND s.id = p_witness
          AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
          AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = a.branch_id)
               OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: witness not found' USING ERRCODE = 'P0002';
  END IF;
  -- Review m3: disposals of one branch serialize here, so the monthly SET-43 sum below sees every earlier one.
  PERFORM pg_advisory_xact_lock(hashtextextended('stock_disposal:' || a.tenant_id::text || ':' || b.branch_id::text, 0));
  v_value := coalesce((SELECT round(p_quantity * c.last_unit_cost)::bigint FROM public.stock_costs c
                        WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id), 0);
  v_today := public.stock_local_date(a.tenant_id, b.branch_id, clock_timestamp());
  v_month := coalesce((SELECT sum(x.value_rupiah) FROM public.stock_disposals x
                        WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.branch_id AND x.state IN ('posted','pending_approval')
                          AND date_trunc('month', public.stock_local_date(a.tenant_id, b.branch_id, x.requested_at)) = date_trunc('month', v_today)), 0);
  v_vial := EXISTS (SELECT 1 FROM public.stock_items i WHERE i.tenant_id = a.tenant_id AND i.id = b.item_id AND i.vial_size IS NOT NULL);
  v_level := CASE WHEN v_value >= (t ->> 'musnah_owner')::bigint THEN 'owner'
                  -- Review m1: an uncosted item (no last_unit_cost) has an unknown value, never "below the threshold".
                  WHEN v_vial OR v_cause <> 'expired' OR v_value >= (t ->> 'musnah_kedua_kejadian')::bigint
                       OR NOT EXISTS (SELECT 1 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id AND c.branch_id = b.branch_id
                                         AND c.item_id = b.item_id AND c.last_unit_cost IS NOT NULL)
                       OR v_month + v_value >= (t ->> 'musnah_kedua_bulan')::bigint THEN 'second'
                  ELSE 'none' END;
  -- Review m2: the witness never approves, so an owner-level disposal cannot be witnessed by an owner (with one owner it
  -- could never be approved).
  IF v_level = 'owner' AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_witness AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the witness cannot approve this disposal' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'none' THEN
    v_approval := public.approval_request('disposal', 'stock_disposal', v_id, btrim(p_reason), b.branch_id, v_value);
  END IF;
  BEGIN
    INSERT INTO public.stock_disposals (id, tenant_id, branch_id, item_id, batch_id, quantity, value_rupiah, cause, reason, witness_id, level, state,
                                       approval_id, command_key, requested_by, requested_as, closed_at)
    VALUES (v_id, a.tenant_id, b.branch_id, b.item_id, b.id, p_quantity, v_value, v_cause, btrim(p_reason), p_witness, v_level,
            CASE WHEN v_level = 'none' THEN 'posted' ELSE 'pending_approval' END, v_approval, p_key, a.staff_id, a.role,
            CASE WHEN v_level = 'none' THEN clock_timestamp() END)
    RETURNING * INTO d;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a disposal with this key exists' USING ERRCODE = '23505';
  END;
  IF v_level = 'none' THEN
    PERFORM public.stock_disposal_post(d, a.staff_id, a.role);
  ELSE
    PERFORM public.audit_append('settings_change', 'stock_disposal', d.id, 'success', 'stock_disposal_requested');
  END IF;
  RETURN jsonb_build_object('id', d.id, 'state', d.state, 'level', d.level);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_dispose(text, uuid, numeric, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_dispose(text, uuid, numeric, uuid, text) TO clinic_app;--> statement-breakpoint

-- The `disposal` decision (as stock_count_sync): approved → an owner-level disposal needs the owner, the witness never
-- approves (both fail the decision closed), then the movements post as the approver; rejected | cancelled → closed
-- without stock change.
CREATE FUNCTION public.stock_disposal_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  d public.stock_disposals;
BEGIN
  IF NEW.type <> 'disposal' OR NEW.subject_kind <> 'stock_disposal' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM public.stock_disposals WHERE tenant_id = NEW.tenant_id AND approval_id = NEW.id AND state = 'pending_approval' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NEW.state = 'approved' THEN
    IF d.level = 'owner' AND NEW.decided_as <> 'owner' THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the owner approves this disposal' USING ERRCODE = '42501';
    END IF;
    IF NEW.decided_by = d.witness_id THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: the witness cannot approve the disposal' USING ERRCODE = '42501';
    END IF;
    UPDATE public.stock_disposals SET state = 'posted', closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id RETURNING * INTO d;
    PERFORM public.stock_disposal_post(d, NEW.decided_by, NEW.decided_as);
  ELSIF NEW.state IN ('rejected','cancelled') THEN
    UPDATE public.stock_disposals SET state = NEW.state, closed_at = clock_timestamp() WHERE tenant_id = d.tenant_id AND id = d.id;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_sync() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER approvals_stock_disposal_sync AFTER UPDATE OF state ON public.approvals FOR EACH ROW EXECUTE FUNCTION public.stock_disposal_sync();--> statement-breakpoint

-- Pemusnahan reader (stock readers; a branch role reads its active branch): the branch's disposals (newest 50, item
-- and staff names, no clinical content) and, for the pharmacist, the witnesses it may name.
CREATE FUNCTION public.stock_disposal_view(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  v_branch uuid := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
BEGIN
  RETURN jsonb_build_object(
    'disposals', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'batch_id', x.batch_id, 'batch_no', b.batch_no, 'name', lb.name, 'unit', i.unit,
               'quantity', x.quantity, 'value', x.value_rupiah, 'cause', x.cause, 'reason', x.reason, 'level', x.level, 'state', x.state,
               'approval_id', x.approval_id, 'requested_at', x.requested_at,
               'requested_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.requested_by),
               'witness_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = x.tenant_id AND s.id = x.witness_id))
             ORDER BY x.requested_at DESC, x.id DESC)
        FROM (SELECT * FROM public.stock_disposals y WHERE y.tenant_id = a.tenant_id AND y.branch_id = v_branch ORDER BY y.requested_at DESC, y.id DESC LIMIT 50) x
        JOIN public.stock_batches b ON b.tenant_id = x.tenant_id AND b.id = x.batch_id
        JOIN public.stock_items i ON i.tenant_id = x.tenant_id AND i.id = x.item_id
        CROSS JOIN LATERAL public.stock_item_label(i.tenant_id, i.catalog_item_id) lb), '[]'::jsonb),
    'witnesses', CASE WHEN a.role <> 'pharmacist' THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.display_name) ORDER BY s.display_name, s.id)
        FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
       WHERE s.tenant_id = a.tenant_id AND s.id <> a.staff_id
         AND m.effective_from <= now() AND (m.effective_to IS NULL OR m.effective_to > now())
         AND (EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = s.tenant_id AND sb.staff_id = s.id AND sb.branch_id = v_branch)
              OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role IN ('owner','admin_pusat')))), '[]'::jsonb) END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_disposal_view(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.stock_disposal_view(uuid) TO clinic_app;--> statement-breakpoint
-- END stock (E2-04)

-- Review M1 (E2-04): StockDisposed reaches the GL. ledger_post_event re-created from 0141 (its latest definition) with only
-- the StockDisposed branch added: ledger_rule_stock posts Dr waste_expense / Cr inventory at the moving-average value of the
-- disposal's `waste` movements (the same rule and accounts as material waste), keyed 'stock_waste:<disposal id>' (idempotent
-- per fact). Same SECURITY DEFINER, search_path, tenant check and grants.
CREATE OR REPLACE FUNCTION public.ledger_post_event(p_event uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.domain_events;
  p jsonb;
BEGIN
  SELECT * INTO e FROM public.domain_events x WHERE x.id = p_event;
  IF e.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: event' USING ERRCODE = 'P0002';
  END IF;
  -- a bound caller (the consumer binds the event's tenant) may only post its own tenant's events
  IF public.app_tenant_id() IS DISTINCT FROM e.tenant_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: event of another tenant' USING ERRCODE = '42501';
  END IF;
  p := e.payload;
  RETURN CASE e.type
    WHEN 'PaymentAllocated' THEN public.ledger_rule_payment_allocated(e.tenant_id, (p ->> 'allocation_id')::uuid, e.id)
    WHEN 'TreatmentFinished' THEN public.ledger_rule_treatment_finished(e.tenant_id, (p ->> 'execution_id')::uuid, e.id)
    WHEN 'SessionRedeemed' THEN public.ledger_rule_session_redeemed(e.tenant_id, (p ->> 'session_id')::uuid, e.id)
    WHEN 'ConsultationFeeCharged' THEN public.ledger_rule_consultation_charged(e.tenant_id, (p ->> 'invoice_line_id')::uuid, e.id)
    WHEN 'ProductHandedOver' THEN public.ledger_rule_product_handed(e.tenant_id, (p ->> 'dispensing_id')::uuid, e.id)
    WHEN 'BalanceToppedUp' THEN public.ledger_rule_balance_topped_up(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'BalanceMoved' THEN public.ledger_rule_balance_moved(e.tenant_id, (p ->> 'entry_id')::uuid, e.id)
    WHEN 'ReceivableCreated' THEN public.ledger_rule_receivable_created(e.tenant_id, (p ->> 'receivable_id')::uuid, e.id)
    WHEN 'ReceivableCollected' THEN public.ledger_rule_receivable_collected(e.tenant_id, (p ->> 'payment_id')::uuid, e.id)
    WHEN 'ReceivableWrittenOff' THEN public.ledger_rule_receivable_written_off(e.tenant_id, (p ->> 'write_off_id')::uuid, e.id)
    WHEN 'BookingDepositReceived' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'received', e.id)
    WHEN 'BookingDepositApplied' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'applied', e.id)
    WHEN 'BookingDepositForfeited' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'forfeited', e.id)
    WHEN 'BookingDepositRefunded' THEN public.ledger_rule_deposit(e.tenant_id, (p ->> 'deposit_id')::uuid, 'refunded', e.id)
    WHEN 'RefundPaid' THEN public.ledger_rule_refund_paid(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'ProductReturned' THEN public.ledger_rule_product_returned(e.tenant_id, (p ->> 'refund_id')::uuid, e.id)
    WHEN 'StockConsumed' THEN public.ledger_rule_stock(e.tenant_id, 'material_consumption', (p ->> 'consumption_id')::uuid, 'consume', e.id)
    WHEN 'StockWasted' THEN coalesce(public.ledger_rule_stock(e.tenant_id, 'material_waste', (p ->> 'waste_id')::uuid, 'waste', e.id),
                                     public.ledger_rule_stock(e.tenant_id, 'material_return', (p ->> 'return_id')::uuid, 'waste', e.id))
    -- 0147 (E2-04): a pharmacy disposal, Dr waste_expense / Cr inventory at the value of its `waste` movements.
    WHEN 'StockDisposed' THEN public.ledger_rule_stock(e.tenant_id, 'stock_disposal', (p ->> 'disposal_id')::uuid, 'waste', e.id)
    WHEN 'CommissionAccrued' THEN public.ledger_rule_commission(e.tenant_id, 'accrued', (p ->> 'entitlement_id')::uuid, e.id)
    WHEN 'CommissionAdjusted' THEN public.ledger_rule_commission(e.tenant_id, 'adjusted', (p ->> 'adjustment_id')::uuid, e.id)
    WHEN 'CommissionPaid' THEN public.ledger_rule_commission(e.tenant_id, 'paid', (p ->> 'batch_id')::uuid, e.id)
    WHEN 'StockTransferred' THEN public.ledger_rule_stock_transferred(e.tenant_id, (p ->> 'transfer_id')::uuid, p ->> 'state', e.id)
    WHEN 'GoodsReceived' THEN public.ledger_rule_goods_received(e.tenant_id, (p ->> 'receipt_id')::uuid, e.id)
    WHEN 'SupplierInvoiceRecorded' THEN public.ledger_rule_supplier_invoice(e.tenant_id, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'ExpenseRecorded' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, false, e.id)
    WHEN 'ExpenseReversed' THEN public.ledger_rule_expense(e.tenant_id, (p ->> 'expense_id')::uuid, true, e.id)
    WHEN 'SupplierPaymentAllocated' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, (p ->> 'invoice_id')::uuid, false, e.id)
    WHEN 'SupplierPaymentReversed' THEN public.ledger_rule_supplier_payment(e.tenant_id, (p ->> 'payment_id')::uuid, NULL, true, e.id)
    WHEN 'SupplierReturned' THEN public.ledger_rule_supplier_returned(e.tenant_id, (p ->> 'return_id')::uuid, e.id)
    WHEN 'SupplierCreditApplied' THEN public.ledger_rule_supplier_credit(e.tenant_id, (p ->> 'credit_note_id')::uuid, (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'InvoiceVoided' THEN public.ledger_rule_reversal(e.tenant_id, 'InvoiceVoided', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierInvoiceReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierInvoiceReversed', (p ->> 'invoice_id')::uuid, e.id)
    WHEN 'SupplierCreditReversed' THEN public.ledger_rule_reversal(e.tenant_id, 'SupplierCreditReversed', (p ->> 'credit_note_id')::uuid, e.id)
    WHEN 'InvoiceIssued' THEN public.ledger_wake_visit(e.tenant_id,
      (SELECT i.visit_id FROM public.invoices i WHERE i.tenant_id = e.tenant_id AND i.id = (p ->> 'invoice_id')::uuid))
    WHEN 'ApprovalDecided' THEN CASE WHEN p ->> 'approval_type' = 'manual_discount' AND p ->> 'subject_kind' = 'invoice_line' THEN
      public.ledger_wake_visit(e.tenant_id, (SELECT i.visit_id FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                              WHERE l.tenant_id = e.tenant_id AND l.id = (p ->> 'subject_id')::uuid)) END
    WHEN 'OpeningImportApplied' THEN public.ledger_rule_opening_import(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    WHEN 'OpeningImportReversed' THEN public.ledger_rule_opening_import_reversed(e.tenant_id, (p ->> 'fact_id')::uuid, e.id)
    ELSE NULL END;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.ledger_post_event(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.ledger_post_event(uuid) TO clinic_app;--> statement-breakpoint

-- The ledger.posting consumer is subscribed by event type (0123, extended as in 0141): add StockDisposed.
UPDATE public.event_consumers
   SET event_types = (SELECT array_agg(DISTINCT x) FROM unnest(event_types || ARRAY['StockDisposed']) AS x)
 WHERE name = 'ledger.posting';--> statement-breakpoint
