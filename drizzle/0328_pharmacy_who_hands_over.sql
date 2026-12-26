-- 0328_pharmacy_who_hands_over: q-pharma (DECIDED-q-pharma.md P1, P2, P3, P3B, P4, P18, P19, P20). REVIEW_REQUIRED (R3: who receives prescription medicine).
-- Expand-only: one new table, two empty columns on dispensings, one relaxed check, new helpers and new bodies. No row is changed; a finished hand-over keeps its state.
-- What the law asks is on at once: a registration number that stands for obat keras needs a prescription, whatever group was chosen or none (UU 17/2023 art. 320,
-- PP 28/2024 art. 922(1), Permenkes 5/2026 art. 77(3)). What a clinic must prepare first waits for its own start date (pharmacy_rule_starts): the SIPA of the
-- pharmacist and obat bebas / bebas terbatas on prescription (Peraturan BPOM 5/2026 annex 2.64). No authority or pharmacist approved these choices.
ALTER TABLE "dispensings" ADD COLUMN "received_by_name" text;--> statement-breakpoint
ALTER TABLE "dispensings" ADD COLUMN "received_by_relation" text;--> statement-breakpoint
ALTER TABLE "dispensings" ADD CONSTRAINT "dispensings_receiver_check" CHECK (("dispensings"."received_by_name" is null) = ("dispensings"."received_by_relation" is null)
      and ("dispensings"."received_by_name" is null or "dispensings"."state" = 'handed' and length(btrim("dispensings"."received_by_name")) between 2 and 120
           and "dispensings"."received_by_relation" in ('pasangan','orang_tua','anak','keluarga','pendamping')));--> statement-breakpoint
-- P18: the responsible person may name cosmetics and devices while the branch has no pharmacist (stock_item_profile_set decides when)
ALTER TABLE "stock_item_profiles" DROP CONSTRAINT "stock_item_profiles_check";--> statement-breakpoint
ALTER TABLE "stock_item_profiles" ADD CONSTRAINT "stock_item_profiles_check" CHECK ("stock_item_profiles"."product_group" in ('prescription','otc','cosmetic','device','compounded')
      and ("stock_item_profiles"."as" = 'pharmacist' or "stock_item_profiles"."as" = 'facility_head' and "stock_item_profiles"."product_group" in ('cosmetic','device'))
      and not ("stock_item_profiles"."injectable" and "stock_item_profiles"."product_group" = 'cosmetic')
      and ("stock_item_profiles"."maker" is null or length(btrim("stock_item_profiles"."maker")) between 2 and 120)
      and ("stock_item_profiles"."form" is null or length(btrim("stock_item_profiles"."form")) between 2 and 60)
      and ("stock_item_profiles"."strength" is null or length(btrim("stock_item_profiles"."strength")) between 1 and 60)
      and ("stock_item_profiles"."pack_content" is null or length(btrim("stock_item_profiles"."pack_content")) between 1 and 60)
      and "stock_item_profiles"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$');--> statement-breakpoint
-- P3B: whether the front office and the doctor may hand over cosmetics at a branch; append-only, the newest row counts, no row = no
CREATE TABLE "cosmetic_handover_choices" (
	"id" uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"active" boolean NOT NULL,
	"command_key" text NOT NULL,
	"by" uuid NOT NULL,
	"as" text NOT NULL,
	"at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "cosmetic_handover_choices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "cosmetic_handover_choices_command_key" UNIQUE("tenant_id","command_key"),
	CONSTRAINT "cosmetic_handover_choices_check" CHECK ("cosmetic_handover_choices"."as" in ('pharmacist','facility_head') and "cosmetic_handover_choices"."command_key" ~ '^[A-Za-z0-9_.:-]{8,128}$')
);
--> statement-breakpoint
CREATE INDEX "cosmetic_handover_choices_branch_idx" ON "cosmetic_handover_choices" USING btree ("tenant_id","branch_id","at");--> statement-breakpoint
ALTER TABLE "cosmetic_handover_choices" ADD CONSTRAINT "cosmetic_handover_choices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cosmetic_handover_choices" ADD CONSTRAINT "cosmetic_handover_choices_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cosmetic_handover_choices" ADD CONSTRAINT "cosmetic_handover_choices_by_fk" FOREIGN KEY ("tenant_id","by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.cosmetic_handover_choices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.cosmetic_handover_choices', 'branch-scoped', 'pharmacy', '{}', 'cosmetic_handover_set (src/modules/pharmacy/cosmetics.ts)', 'the branch where cosmetics are handed over');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.cosmetic_handover_choices', 'never');--> statement-breakpoint
CREATE TRIGGER cosmetic_handover_choices_no_truncate BEFORE TRUNCATE ON public.cosmetic_handover_choices FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.cosmetic_handover_choices ENABLE ALWAYS TRIGGER cosmetic_handover_choices_no_truncate;--> statement-breakpoint
CREATE TRIGGER cosmetic_handover_choices_immutable BEFORE UPDATE OR DELETE ON public.cosmetic_handover_choices FOR EACH ROW EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.cosmetic_handover_choices ENABLE ALWAYS TRIGGER cosmetic_handover_choices_immutable;--> statement-breakpoint
-- P1: the exact class a registration number stands for, for the label and for P4. NULL = no class of its own here (the group name is shown).
CREATE FUNCTION public.registration_class(p_no text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN x.n ~ '^[DG]K[A-Z]\d' THEN 'keras' WHEN x.n ~ '^[DG]B[A-Z]\d' THEN 'bebas' WHEN x.n ~ '^[DG]T[A-Z]\d' THEN 'bebas_terbatas' WHEN x.n ~ '^S[DIL]\d' THEN 'suplemen'
              WHEN x.n ~ '^(T[RIL]|HT|FF)\d' THEN 'bahan_alam' WHEN x.n ~ '^N[A-E]\d' THEN 'kosmetik' WHEN x.n ~ '^(AK|PK)[LD]\d' THEN 'alkes' END
    FROM (SELECT upper(regexp_replace(coalesce(p_no, ''), '[^A-Za-z0-9]', '', 'g')) AS n) x
$$;--> statement-breakpoint
-- P2: the number of a product says obat keras. Independent of the chosen group and of the start date.
CREATE FUNCTION public.stock_item_number_rx(p_tenant uuid, p_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT public.registration_group(si.registration_no) = 'prescription' FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.id = p_item), false)
$$;--> statement-breakpoint
-- P4: from the clinic's own start date obat bebas and obat bebas terbatas leave on a prescription. Kept apart from P2: when BPOM or Kemenkes explains annex 2.64
-- of Peraturan BPOM 5/2026 differently, this one function returns false.
CREATE FUNCTION public.stock_item_clinic_rx(p_tenant uuid, p_branch uuid, p_item uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.pharmacy_rules_on(p_tenant, p_branch, p_at)
     AND coalesce((SELECT public.registration_class(si.registration_no) IN ('bebas','bebas_terbatas') FROM public.stock_items si WHERE si.tenant_id = p_tenant AND si.id = p_item), false)
$$;--> statement-breakpoint
-- Whether a product may only be asked for on a prescription now: the group or the number is enough (a wrong group never wins), or P4.
CREATE FUNCTION public.stock_item_needs_rx(p_tenant uuid, p_branch uuid, p_item uuid, p_at timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.stock_item_group(p_tenant, p_item) IN ('prescription','compounded'), false) OR public.stock_item_number_rx(p_tenant, p_item)
      OR public.stock_item_clinic_rx(p_tenant, p_branch, p_item, p_at)
$$;--> statement-breakpoint
-- P3: take-home medicine that only a pharmacist with a SIPA of this branch may hand over or make
CREATE FUNCTION public.dispensing_sipa_needed(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$ SELECT public.dispensing_medicine(d) OR public.stock_item_number_rx(d.tenant_id, d.stock_item_id) $$;--> statement-breakpoint
-- P18: does somebody work here as pharmacist, and has one of them a verified SIPA of this branch today
CREATE FUNCTION public.branch_pharmacist(p_tenant uuid, p_branch uuid, p_sipa boolean) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = p_tenant AND sb.branch_id = p_branch AND sb.role = 'pharmacist'
                    AND public.consent_staff_role(sb.tenant_id, sb.staff_id, sb.branch_id, 'pharmacist')
                    AND (NOT p_sipa OR public.pharmacist_sipa(sb.tenant_id, sb.staff_id, sb.branch_id, public.stock_local_date(p_tenant, p_branch, clock_timestamp())) IS NOT NULL))
$$;--> statement-breakpoint
-- P3B: the newest choice of a branch; none = no
CREATE FUNCTION public.cosmetic_handover_on(p_tenant uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce((SELECT c.active FROM public.cosmetic_handover_choices c WHERE c.tenant_id = p_tenant AND c.branch_id = p_branch ORDER BY c.at DESC, c.id DESC LIMIT 1), false)
$$;--> statement-breakpoint
-- A notified cosmetic without a prescription: the group AND the number say so, and it is no special item
CREATE FUNCTION public.dispensing_plain_cosmetic(d public.dispensings) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT d.prescription_item_id IS NULL AND public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) IS NOT DISTINCT FROM 'cosmetic'
     AND coalesce((SELECT public.registration_class(si.registration_no) = 'kosmetik' AND NOT public.pharmacy_special(si.tenant_id, si.catalog_item_id)
                     FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id), false)
$$;--> statement-breakpoint
-- What is known about allergies of the patient of a hand-over: 'recorded', 'unknown' (only "Tidak tahu"), 'none' (asked, nothing) or 'ask' (never asked, or a buyer without a name)
CREATE FUNCTION public.dispensing_allergy_state(d public.dispensings) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.patient_id IS NULL THEN 'ask' WHEN jsonb_array_length(public.exam_cautions(d.tenant_id, d.patient_id)) > 0 THEN 'recorded'
              ELSE (SELECT CASE WHEN bool_or(lower(btrim(f.value)) <> 'tidak tahu') THEN 'none' WHEN count(*) > 0 THEN 'unknown' ELSE 'ask' END
                      FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                     WHERE f.tenant_id = d.tenant_id AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                       AND f.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id)))) END
$$;--> statement-breakpoint
-- Refuses a hand-over by somebody who is not a pharmacist, unless it is a plain cosmetic at a branch that switched it on. A recorded or unknown allergy is not for the front office.
CREATE FUNCTION public.cosmetic_handover_assert(d public.dispensings, p_role text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT public.cosmetic_handover_on(d.tenant_id, d.branch_id) OR NOT public.dispensing_plain_cosmetic(d) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_hands_over' USING ERRCODE = '42501';
  END IF;
  IF p_role <> 'doctor' AND public.dispensing_allergy_state(d) IN ('recorded','unknown') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: allergy_to_clinician' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.registration_class(text), public.stock_item_number_rx(uuid, uuid), public.stock_item_clinic_rx(uuid, uuid, uuid, timestamptz),
  public.stock_item_needs_rx(uuid, uuid, uuid, timestamptz), public.dispensing_sipa_needed(public.dispensings), public.branch_pharmacist(uuid, uuid, boolean),
  public.cosmetic_handover_on(uuid, uuid), public.dispensing_plain_cosmetic(public.dispensings), public.dispensing_allergy_state(public.dispensings),
  public.cosmetic_handover_assert(public.dispensings, text) FROM PUBLIC;--> statement-breakpoint
-- kasir_counter_items: from 0253. P2, P4: not what needs a prescription by its group or its number.
CREATE OR REPLACE FUNCTION public.kasir_counter_items(p_branch uuid, p_query text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.kasir_reader(p_branch);
  v_q text := NULLIF(btrim(coalesce(p_query, '')), '');
BEGIN
  IF a.branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: branch' USING ERRCODE = '22023';
  END IF;
  IF length(v_q) > 80 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(x.j ORDER BY x.n) FROM (
      SELECT jsonb_build_object('item_id', ci.id, 'code', ci.code, 'name', cv.name, 'tax_category', cv.tax_category,
               'price', public.catalog_branch_price(ci.id, a.branch_id, clock_timestamp())) j, lower(cv.name) n
        FROM public.catalog_items ci JOIN public.catalog_versions cv ON cv.tenant_id = ci.tenant_id AND cv.item_id = ci.id AND cv.state = 'active'
       WHERE ci.tenant_id = a.tenant_id AND ci.kind = 'product'
         AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = ci.tenant_id AND si.catalog_item_id = ci.id AND si.active
                        AND NOT public.stock_item_needs_rx(si.tenant_id, a.branch_id, si.id, clock_timestamp())
                        AND NOT (public.pharmacy_rules_on(ci.tenant_id, a.branch_id, clock_timestamp()) AND public.stock_item_incomplete(si) IS NOT NULL))
         AND NOT public.pharmacy_special(ci.tenant_id, ci.id)
         AND (v_q IS NULL OR strpos(lower(cv.name), lower(v_q)) > 0 OR strpos(lower(ci.code), lower(v_q)) > 0)
       ORDER BY lower(cv.name) LIMIT 50) x), '[]'::jsonb);
END
$function$;--> statement-breakpoint
-- dispensings_guard: from 0253. P2, P4: the number counts beside the group, and a product chosen in a visit is refused before it is billed.
CREATE OR REPLACE FUNCTION public.dispensings_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  k public.prescription_pickups;
  pi public.prescription_items;
  si public.stock_items;
  v_ids text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'dispensings are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'queued' OR NEW.prepared_at IS NOT NULL
       OR NEW.visit_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.branch_id = NEW.branch_id AND v.id = NEW.visit_id AND v.closed_at IS NULL)
       OR NEW.visit_id IS NULL AND NOT EXISTS (
            SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
             WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id AND i.branch_id = NEW.branch_id AND (i.counter OR i.visit_id IS NOT NULL) AND i.state = 'issued'
               AND i.patient_id IS NOT DISTINCT FROM NEW.patient_id) THEN
      RAISE EXCEPTION 'a dispensing opens queued on an open visit or an issued counter sale' USING ERRCODE = '42501';
    END IF;
    -- 0253: the first row of a sale without a visit. Billed from a pick-up it carries its prescription; anything else may not be a medicine that needs one, nor
    -- (from the clinic's own start date) a product without a group or a number.
    IF NEW.visit_id IS NULL AND NEW.part = 1 THEN
      v_ids := NULLIF(current_setting('app.rx_pickup', true), '');
      IF v_ids IS NOT NULL THEN
        SELECT x.* INTO k FROM public.prescription_pickups x JOIN public.prescription_items y ON y.tenant_id = x.tenant_id AND y.id = x.prescription_item_id
          JOIN public.prescriptions r ON r.tenant_id = x.tenant_id AND r.id = x.prescription_id
         WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.id = ANY (v_ids::uuid[]) AND x.state = 'waiting' AND y.stock_item_id = NEW.stock_item_id AND x.quantity = NEW.quantity
           AND public.patient_canonical(r.tenant_id, r.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id) ORDER BY x.id LIMIT 1 FOR UPDATE OF x;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'ERR_VERSION_CONFLICT: pickup_closed' USING ERRCODE = '55000';
        END IF;
        SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = k.tenant_id AND x.id = k.prescription_item_id;
        NEW.prescription_item_id := pi.id;
        NEW.external_use := pi.external_use;
        NEW.supply_days := ceil(pi.supply_days * k.quantity / pi.quantity);
        UPDATE public.prescription_pickups SET state = 'billed', invoice_line_id = NEW.invoice_line_id, closed_by = (SELECT i.issued_by FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id
               AND l.invoice_id = i.id WHERE l.tenant_id = NEW.tenant_id AND l.id = NEW.invoice_line_id), closed_at = clock_timestamp() WHERE tenant_id = k.tenant_id AND id = k.id;
      ELSIF NEW.prescription_item_id IS NOT NULL THEN
        RAISE EXCEPTION 'a repeat is billed from its pick-up' USING ERRCODE = '42501';
      ELSE
        SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.stock_item_id;
        IF public.stock_item_needs_rx(si.tenant_id, NEW.branch_id, si.id, NEW.queued_at) THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
        ELSIF public.pharmacy_rules_on(NEW.tenant_id, NEW.branch_id, NEW.queued_at) AND public.stock_item_incomplete(si) IS NOT NULL THEN
          RAISE EXCEPTION 'ERR_INVALID_INPUT: product_incomplete' USING ERRCODE = '22023';
        END IF;
      END IF;
    -- 0328: a product chosen in a visit without a prescription; before, it was billed and paid first and refused at the hand-over
    ELSIF NEW.visit_id IS NOT NULL AND NEW.part = 1 AND NEW.prescription_item_id IS NULL AND public.stock_item_needs_rx(NEW.tenant_id, NEW.branch_id, NEW.stock_item_id, NEW.queued_at) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: needs_prescription' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
  END IF;
  -- 0188: a refund of some of the units lowers a waiting dispensing; nothing else changes with it, and it never grows.
  -- 0253: so does a hand-over split in parts; the pharmacist fills in the days it lasts.
  IF OLD.state IN ('queued','prepared') AND NEW.quantity > 0 AND NEW.quantity <= OLD.quantity AND to_jsonb(NEW) <> to_jsonb(OLD)
     AND to_jsonb(NEW) - 'quantity' - 'supply_days' = to_jsonb(OLD) - 'quantity' - 'supply_days' THEN
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.branch_id, NEW.visit_id, NEW.patient_id, NEW.selection_item_id, NEW.prescription_item_id, NEW.invoice_line_id, NEW.stock_item_id, NEW.quantity,
      NEW.external_use, NEW.queued_at, NEW.part, NEW.supply_days)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.branch_id, OLD.visit_id, OLD.patient_id, OLD.selection_item_id, OLD.prescription_item_id, OLD.invoice_line_id, OLD.stock_item_id, OLD.quantity,
      OLD.external_use, OLD.queued_at, OLD.part, OLD.supply_days)
     OR OLD.state IN ('handed','cancelled')
     OR NOT (OLD.state = 'queued' AND NEW.state IN ('prepared','cancelled') OR OLD.state = 'prepared' AND NEW.state IN ('handed','cancelled'))
     OR OLD.prepared_at IS NOT NULL AND (NEW.prepared_at, NEW.prepared_by, NEW.prepare_key, NEW.depot_id) IS DISTINCT FROM (OLD.prepared_at, OLD.prepared_by, OLD.prepare_key, OLD.depot_id) THEN
    RAISE EXCEPTION 'a dispensing moves queued → prepared → handed or cancelled, once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;--> statement-breakpoint
-- dispensing_blocker: from 0253. P2, P4: the number counts for a row that still waits; a finished one does not change.
CREATE OR REPLACE FUNCTION public.dispensing_blocker(d dispensings)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT coalesce(public.pharmacy_rx_blocker(d),
    CASE WHEN d.visit_id IS NOT NULL AND d.queued_at >= public.product_gate_from() THEN CASE WHEN d.state IN ('queued','prepared') THEN public.product_bill_blocker(d) END
         WHEN d.visit_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = d.tenant_id AND v.id = d.visit_id AND v.payment IN ('in_progress','blocked'))
              OR d.visit_id IS NULL AND EXISTS (SELECT 1 FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                                                  WHERE l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id
                                                    AND (i.state <> 'issued' OR public.kasir_outstanding(i.tenant_id, i.id) > 0))
         THEN 'payment_unpaid' END,
    CASE WHEN EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND public.pharmacy_special(si.tenant_id, si.catalog_item_id))
         THEN 'special_item' END,
    -- 0253 (STOCK-20): marked as a medicine that needs a prescription before it was asked for; or, from the clinic's own start date, without a group or a number
    CASE WHEN d.prescription_item_id IS NULL AND public.stock_item_group(d.tenant_id, d.stock_item_id, d.queued_at) IN ('prescription','compounded')
           OR d.prescription_item_id IS NULL AND d.state IN ('queued','prepared') AND (public.stock_item_number_rx(d.tenant_id, d.stock_item_id)
              OR public.stock_item_clinic_rx(d.tenant_id, d.branch_id, d.stock_item_id, d.queued_at)) THEN 'needs_prescription' END,
    CASE WHEN d.state IN ('queued','prepared') AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at)
          AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id AND public.stock_item_incomplete(si) IS NOT NULL) THEN 'product_incomplete' END,
    -- T-078 (r1 #4): a product whose line has a pending refund is not handed over.
    -- 0188: a visit product too, through its linked or matching line; and none once refunds left no unit to hand over.
    (SELECT CASE WHEN x.pending THEN 'refund_pending'
                 WHEN x.refunded AND (SELECT s.units_left FROM public.line_group_state(d.tenant_id, x.line, NULL, NULL, 'infinity') s) <= 0 THEN 'refunded' END
       FROM (SELECT d.visit_id IS NULL OR d.queued_at < public.product_gate_from() AS old, bool_or(public.refund_reserved(l.tenant_id, l.id) > 0) AS pending, bool_or(l.moved_to_balance > 0) AS refunded, (array_agg(l.id))[1] AS line
               FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
              WHERE l.tenant_id = d.tenant_id AND i.state = 'issued' AND (l.id = d.invoice_line_id OR i.visit_id = d.visit_id) AND public.dispensing_billed_by(d, l)) x WHERE x.old))
$function$;--> statement-breakpoint
-- dispense_prepare: from 0253. P3B: the front office and the doctor for a plain cosmetic, once the branch switched it on.
CREATE OR REPLACE FUNCTION public.dispense_prepare(p_key text, p_dispensing uuid, p_depot uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','fo_cashier','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  v_depot uuid;
  v_block text;
BEGIN
  IF a.role <> 'pharmacist' THEN
    PERFORM public.cosmetic_handover_assert(d, a.role);
  END IF;
  IF d.state <> 'queued' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  v_depot := coalesce(p_depot, public.dispensing_depot(d));
  IF NOT EXISTS (SELECT 1 FROM public.depots x WHERE x.tenant_id = d.tenant_id AND x.branch_id = d.branch_id AND x.id = v_depot AND x.kind IN ('apotek','gudang') AND x.active) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: depot' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.dispensing_batches(d, v_depot);
  BEGIN
    UPDATE public.dispensings SET state = 'prepared', depot_id = v_depot, prepared_at = clock_timestamp(), prepared_by = a.staff_id, prepare_key = p_key
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a preparation with this key exists' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'dispensing', d.id, 'success', 'dispensing_prepared');
END
$function$;--> statement-breakpoint
-- dispense_hand_over: from 0298. P3: medicine only by a pharmacist with a SIPA of this branch (from the start date); P3B; P19: who received it.
CREATE OR REPLACE FUNCTION public.dispense_hand_over(p_key text, p_dispensing uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','fo_cashier','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
  ck constant text[] := public.dispensing_checks(d);
  v_made public.medicine_compoundings;
  v_note text := NULLIF(btrim(coalesce(p ->> 'exception_note', '')), '');
  v_block text;
  v_l record;
BEGIN
  IF a.role <> 'pharmacist' THEN
    PERFORM public.cosmetic_handover_assert(d, a.role);
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'checks' - 'exception_note' - 'batches' - 'receiver' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'checks') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p -> 'checks') k) <> cardinality(ck)
     OR EXISTS (SELECT 1 FROM unnest(ck) c WHERE jsonb_typeof(p -> 'checks' -> c) IS DISTINCT FROM 'boolean')
     OR p ? 'batches' AND (jsonb_typeof(p -> 'batches') IS DISTINCT FROM 'array' OR jsonb_array_length(p -> 'batches') NOT BETWEEN 1 AND 20) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: the seven checks' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 500
     OR (EXISTS (SELECT 1 FROM unnest(ck) c WHERE p -> 'checks' -> c = 'false'::jsonb)) <> (v_note IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: checks_incomplete' USING ERRCODE = '22023';
  END IF;
  -- 0328: an exception or another batch than the first to expire is the pharmacist's to decide
  IF a.role <> 'pharmacist' AND (v_note IS NOT NULL OR p ? 'batches') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_hands_over' USING ERRCODE = '42501';
  END IF;
  IF p ? 'receiver' AND (jsonb_typeof(p -> 'receiver') IS DISTINCT FROM 'object' OR (p -> 'receiver') - 'name' - 'relation' <> '{}'::jsonb
       OR length(btrim(coalesce(p -> 'receiver' ->> 'name', ''))) NOT BETWEEN 2 AND 120
       OR coalesce(p -> 'receiver' ->> 'relation', '') NOT IN ('pasangan','orang_tua','anak','keluarga','pendamping')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: receiver' USING ERRCODE = '22023';
  END IF;
  IF d.state <> 'prepared' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: dispensing %', d.state USING ERRCODE = '55000';
  END IF;
  v_block := public.dispensing_blocker(d);
  IF v_block IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', v_block USING ERRCODE = '55000';
  END IF;
  -- 0253 (STOCK-06): from the clinic's own start date a medicine leaves only with the days it lasts
  IF d.supply_days IS NULL AND public.dispensing_medicine(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, d.queued_at) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: days_missing' USING ERRCODE = '55000';
  END IF;
  IF a.role = 'pharmacist' AND public.dispensing_sipa_needed(d) AND public.pharmacy_rules_on(d.tenant_id, d.branch_id, clock_timestamp())
     AND public.pharmacist_sipa(d.tenant_id, a.staff_id, d.branch_id, public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp())) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: %', CASE WHEN public.branch_pharmacist(d.tenant_id, d.branch_id, true) THEN 'sipa_missing' ELSE 'no_pharmacist_here' END USING ERRCODE = '42501';
  END IF;
  IF public.dispensing_compounded(d) THEN -- STOCK-21
    v_made := public.dispensing_compounding(d);
    IF v_made.id IS NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: %', CASE WHEN EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = d.tenant_id AND c.dispensing_id = d.id) THEN 'compound_too_old' ELSE 'not_compounded' END
        USING ERRCODE = '55000';
    ELSIF NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.last_printed_at >= v_made.at) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
    END IF;
  END IF;
  IF d.external_use AND p -> 'checks' -> 'label' = 'true'::jsonb
     AND NOT EXISTS (SELECT 1 FROM public.labels l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND l.kind = 'external_use') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: label_not_printed' USING ERRCODE = '55000';
  END IF;
  -- The batches: the pharmacist's (each fit in the depot, summing to the quantity) or FEFO; aggregated per batch.
  BEGIN
    IF p ? 'batches' THEN
      IF (SELECT count(DISTINCT x ->> 'batch_id') <> count(*) OR sum((x ->> 'quantity')::numeric) <> d.quantity
            OR bool_or(NOT ((x ->> 'quantity')::numeric > 0 AND scale((x ->> 'quantity')::numeric) <= 4))
            OR bool_or(NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id AND b.branch_id = d.branch_id
                                    AND b.id = (x ->> 'batch_id')::uuid AND b.item_id = d.stock_item_id))
            FROM jsonb_array_elements(p -> 'batches') x) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, (x ->> 'batch_id')::uuid, (x ->> 'quantity')::numeric FROM jsonb_array_elements(p -> 'batches') x;
    ELSE
      INSERT INTO public.dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity)
      SELECT d.tenant_id, d.branch_id, d.id, f.batch_id, sum(f.take) FROM public.dispensing_batches(d, d.depot_id) f GROUP BY f.batch_id;
    END IF;
  EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: batches' USING ERRCODE = '22023';
  END;
  -- 0253: no hand-over from a batch that ends before the medicine does, nor of a compounded medicine from another preparation
  IF EXISTS (SELECT 1 FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
              WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id AND (b.expiry < public.dispensing_until(d) OR v_made.batch_id <> b.id
                   OR EXISTS (SELECT 1 FROM public.medicine_compoundings c WHERE c.tenant_id = b.tenant_id AND c.batch_id = b.id AND c.dispensing_id <> d.id))) THEN
    RAISE EXCEPTION 'ERR_STOCK_UNFIT: batch_too_short' USING ERRCODE = 'P0422';
  END IF;
  -- Lock the batches then the depot's holdings in id order (lock order), re-assert fitness, move.
  PERFORM 1 FROM public.stock_batches b WHERE b.tenant_id = d.tenant_id
     AND b.id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY b.id FOR UPDATE;
  PERFORM 1 FROM public.batch_holdings h WHERE h.tenant_id = d.tenant_id AND h.depot_id = d.depot_id
     AND h.batch_id IN (SELECT l.batch_id FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id) ORDER BY h.id FOR UPDATE;
  FOR v_l IN SELECT * FROM public.dispensing_lines l WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id ORDER BY l.batch_id LOOP
    PERFORM public.stock_assert_fit_depot(d.tenant_id, v_l.batch_id, d.depot_id, v_l.quantity);
    PERFORM public.material_vial_take(d.tenant_id, v_l.batch_id, d.depot_id,
      least(v_l.quantity, coalesce((SELECT v.remaining FROM public.opened_vials v WHERE v.tenant_id = d.tenant_id AND v.batch_id = v_l.batch_id AND v.depot_id = d.depot_id
                                     AND v.state = 'open' AND public.stock_vial_unfit(v) IS NULL), 0)));
    PERFORM public.stock_move_depot(d.tenant_id, v_l.batch_id, d.depot_id, 'dispense', -v_l.quantity, NULL, 'dispensing', d.id, a.staff_id, a.role, NULL);
  END LOOP;
  BEGIN
    UPDATE public.dispensings SET state = 'handed', handed_at = clock_timestamp(), handed_by = a.staff_id, hand_key = p_key, checks = p -> 'checks', exception_note = v_note,
           received_by_name = btrim(p -> 'receiver' ->> 'name'), received_by_relation = p -> 'receiver' ->> 'relation'
     WHERE tenant_id = d.tenant_id AND id = d.id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: a handover with this key exists' USING ERRCODE = '23505';
  END;
  -- T-105 r8 G-VAT-S1 >>
  -- a visit selection product handed over: its exact linked live line recognises the delivered share's VAT now (BILL-6 earlier of payment
  -- or delivery; HYG-023 mechanism). Already paid → 0 more (the payment recognised it). Unlinked / fractional / counter / prescription: none.
  PERFORM public.vat_line_deliver(dl.tenant_id, dl.id, greatest(ceil(d.quantity), (SELECT sum(ceil(x.quantity)) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.state = 'handed' AND (x.invoice_line_id = dl.id OR x.id = dl.dispensing_id OR x.selection_item_id = dl.selection_item_id)))::bigint, dl.quantity, clock_timestamp(), d.id)
     FROM public.invoice_lines dl JOIN public.invoices di ON di.tenant_id = dl.tenant_id AND di.id = dl.invoice_id AND di.state = 'issued'
    WHERE dl.tenant_id = d.tenant_id AND (dl.id = public.dispensing_exact_line(d) AND dl.dispensing_id = d.id
       OR d.selection_item_id IS NOT NULL AND d.quantity = trunc(d.quantity) AND dl.selection_item_id = d.selection_item_id
       OR d.part > 1 AND dl.id = d.invoice_line_id); -- 0253: a later part, over all the parts handed so far
  -- T-105 r8 G-VAT-S1 <<
  IF d.visit_id IS NOT NULL THEN
    PERFORM public.pharmacy_visit_steps(d.tenant_id, d.visit_id);
  END IF;
  PERFORM public.audit_append('sign', 'dispensing', d.id, 'success', 'dispensing_handed');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (d.branch_id, CASE WHEN d.prescription_item_id IS NOT NULL THEN 'MedicationDispensed' ELSE 'ProductHandedOver' END, 'dispensing', d.id,
          jsonb_strip_nulls(jsonb_build_object('dispensing_id', d.id, 'visit_id', d.visit_id, 'invoice_line_id', d.invoice_line_id)));
END
$function$;--> statement-breakpoint
-- P3B: a cosmetic that is paid goes out in one step (prepare and hand over), by the front office or the doctor
CREATE FUNCTION public.cosmetic_hand_over(p_key text, p_dispensing uuid, p jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['fo_cashier','doctor']);
  d public.dispensings := public.dispensing_locked(a.tenant_id, a.branch_id, p_dispensing);
BEGIN
  IF d.state = 'queued' THEN
    PERFORM public.dispense_prepare(p_key, d.id, NULL);
  END IF;
  PERFORM public.dispense_hand_over(p_key, d.id, p);
END
$$;--> statement-breakpoint
-- The choice: the pharmacist with a SIPA here, or the responsible person while no pharmacist works at the branch. Either may switch it off at any time.
CREATE FUNCTION public.cosmetic_handover_set(p_key text, p_active boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist','facility_head']);
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR p_active IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: choice' USING ERRCODE = '22023';
  END IF;
  IF p_active AND a.role = 'facility_head' AND public.branch_pharmacist(a.tenant_id, a.branch_id, false) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_decides' USING ERRCODE = '42501';
  ELSIF p_active AND a.role = 'pharmacist' AND public.pharmacist_sipa(a.tenant_id, a.staff_id, a.branch_id, public.stock_local_date(a.tenant_id, a.branch_id, clock_timestamp())) IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: sipa_missing' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cosmetic_handover:' || a.branch_id::text, 0));
  IF public.cosmetic_handover_on(a.tenant_id, a.branch_id) = p_active THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: choice_same' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.cosmetic_handover_choices (tenant_id, branch_id, active, command_key, by, "as") VALUES (a.tenant_id, a.branch_id, p_active, p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'cosmetic_handover_choice', v_id, 'success', CASE WHEN p_active THEN 'cosmetic_handover_on' ELSE 'cosmetic_handover_off' END);
  RETURN v_id;
END
$$;--> statement-breakpoint
-- Serahkan Produk: only plain cosmetics of this branch, no prescription, no other product, no allergy text. Names, amounts and what still stops one.
CREATE FUNCTION public.cosmetic_handover_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_reader(ARRAY['fo_cashier','doctor']);
  b public.branches;
  v_on boolean := public.cosmetic_handover_on(a.tenant_id, a.branch_id);
BEGIN
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = a.branch_id;
  RETURN jsonb_build_object('role', a.role, 'active', v_on, 'pharmacist', public.branch_pharmacist(a.tenant_id, a.branch_id, false),
    'waiting', CASE WHEN NOT v_on THEN '[]'::jsonb ELSE coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'patient', public.pharmacy_dispensing_patient(d), 'item', public.pharmacy_item_name(d.tenant_id, d.stock_item_id), 'quantity', d.quantity,
               'batches', public.dispensing_hint(d, coalesce(d.depot_id, public.dispensing_depot(d))), 'blocker', public.dispensing_blocker(d), 'allergy', public.dispensing_allergy_state(d)) ORDER BY d.queued_at, d.id)
        FROM public.dispensings d LEFT JOIN public.visits v ON v.tenant_id = d.tenant_id AND v.id = d.visit_id
       WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state IN ('queued','prepared') AND v.closed_at IS NULL AND public.dispensing_plain_cosmetic(d)), '[]'::jsonb) END,
    'handed_today', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'patient', public.pharmacy_dispensing_patient(d), 'item', public.pharmacy_item_name(d.tenant_id, d.stock_item_id), 'quantity', d.quantity,
               'at', d.handed_at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by)) ORDER BY d.handed_at DESC, d.id)
        FROM public.dispensings d WHERE d.tenant_id = a.tenant_id AND d.branch_id = a.branch_id AND d.state = 'handed' AND public.dispensing_plain_cosmetic(d)
         AND (d.handed_at AT TIME ZONE b.timezone)::date = (clock_timestamp() AT TIME ZONE b.timezone)::date), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- P20: what still has to be prepared before the group rules start; for the home page of the pharmacist, the responsible person and the owner
CREATE FUNCTION public.pharmacy_rules_open() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('pharmacist','facility_head','owner') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read stock' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('started', coalesce((SELECT r.active FROM public.pharmacy_rule_starts r WHERE r.tenant_id = a.tenant_id ORDER BY r.at DESC, r.id DESC LIMIT 1), false),
    'products', (SELECT count(*) FROM public.stock_items si JOIN public.catalog_items ci ON ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product' WHERE si.tenant_id = a.tenant_id AND si.active),
    'incomplete', (SELECT count(*) FROM public.stock_items si WHERE si.tenant_id = a.tenant_id AND si.active AND public.stock_item_incomplete(si) IS NOT NULL));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cosmetic_hand_over(text, uuid, jsonb), public.cosmetic_handover_set(text, boolean), public.cosmetic_handover_list(), public.pharmacy_rules_open() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cosmetic_hand_over(text, uuid, jsonb), public.cosmetic_handover_set(text, boolean), public.cosmetic_handover_list(), public.pharmacy_rules_open() TO clinic_app;--> statement-breakpoint
-- exam_plans_json: from 0310. P2, P4: rx, the product leaves only on a prescription.
CREATE OR REPLACE FUNCTION public.exam_plans_json(p_tenant uuid, p_patient uuid, p_branch uuid, p_full boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'state', c.state, 'created_at', c.created_at)
           || CASE WHEN p_full THEN jsonb_build_object('condition', c.condition, 'created_exam_id', c.created_exam_id) ELSE '{}'::jsonb END
           || jsonb_build_object('items', coalesce((
                SELECT jsonb_agg(x.j ORDER BY x.stage, x.created_at, x.id) FROM (
                  SELECT t.stage, t.created_at, t.id, jsonb_build_object('id', t.id, 'stage', t.stage, 'item_id', it.id, 'version_id', cv.id,
                           'name', cv.name, 'kind', it.kind, 'qty', t.qty, 'unit_price', pr.price, 'line_total', t.qty * pr.price)
                         || CASE WHEN p_full THEN jsonb_strip_nulls(jsonb_build_object('dose_micro', t.dose_micro, 'dose_unit', t.dose_unit, 'note', t.note, 'examination_id', t.examination_id)) ELSE '{}'::jsonb END
                         || CASE WHEN public.consent_refused(t.tenant_id, t.plan_id, t.id) THEN '{"refused": true}'::jsonb ELSE '{}'::jsonb END
                         || CASE WHEN public.contraindication_held(t.tenant_id, t.id) THEN '{"held": true}'::jsonb ELSE '{}'::jsonb END
                         || CASE WHEN it.kind = 'product' AND EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = it.tenant_id AND si.catalog_item_id = it.id AND si.active
                                                                         AND public.stock_item_needs_rx(si.tenant_id, p_branch, si.id, clock_timestamp())) THEN '{"rx": true}'::jsonb ELSE '{}'::jsonb END AS j
                    FROM public.plan_items t
                    JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
                    JOIN public.catalog_items it ON it.tenant_id = cv.tenant_id AND it.id = cv.item_id
                    CROSS JOIN LATERAL (SELECT public.catalog_branch_price(it.id, p_branch) AS price) pr
                   WHERE t.tenant_id = c.tenant_id AND t.plan_id = c.id AND t.removed_at IS NULL) x), '[]'::jsonb))
           ORDER BY c.created_at, c.id), '[]'::jsonb)
    FROM public.care_plans c
   WHERE c.tenant_id = p_tenant AND c.state = 'active'
     AND c.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient)))
$$;--> statement-breakpoint
-- stock_item_profile_set: from 0266. P18: the responsible person names cosmetics and devices while the branch has no pharmacist, and never changes what a pharmacist called a medicine.
CREATE OR REPLACE FUNCTION public.stock_item_profile_set(p_key text, p_item uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['pharmacist','facility_head'], 'configuration', NULL);
  si public.stock_items;
  v_group text := p ->> 'group';
  v_inj boolean;
  v_none boolean;
  v_number text;
  v_id uuid;
BEGIN
  IF p_key IS NULL OR p_key !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'group' - 'injectable' - 'no_pack_number' - 'maker' - 'form' - 'strength' - 'pack_content' <> '{}'::jsonb
     OR v_group IS NULL OR v_group NOT IN ('prescription','otc','cosmetic','device','compounded')
     OR p ? 'injectable' AND jsonb_typeof(p -> 'injectable') <> 'boolean' OR p ? 'no_pack_number' AND jsonb_typeof(p -> 'no_pack_number') <> 'boolean'
     OR length(btrim(coalesce(p ->> 'maker', 'xx'))) NOT BETWEEN 2 AND 120 OR length(btrim(coalesce(p ->> 'form', 'xx'))) NOT BETWEEN 2 AND 60
     OR length(btrim(coalesce(p ->> 'strength', 'x'))) NOT BETWEEN 1 AND 60 OR length(btrim(coalesce(p ->> 'pack_content', 'x'))) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: profile' USING ERRCODE = '22023';
  END IF;
  v_inj := coalesce((p ->> 'injectable')::boolean, false);
  v_none := coalesce((p ->> 'no_pack_number')::boolean, false);
  SELECT * INTO si FROM public.stock_items x WHERE x.tenant_id = a.tenant_id AND x.id = p_item FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: stock item not found' USING ERRCODE = 'P0002';
  END IF;
  IF a.role = 'facility_head' AND (v_group NOT IN ('cosmetic','device') OR v_inj OR public.stock_item_number_rx(si.tenant_id, si.id)
       OR public.stock_item_group(si.tenant_id, si.id) IN ('prescription','otc','compounded')
       OR public.branch_pharmacist(a.tenant_id, (SELECT l.branch_id FROM public.tenant_actor_lock() l), false)) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: pharmacist_decides' USING ERRCODE = '42501';
  END IF;
  v_number := NULLIF(btrim(coalesce(si.registration_no, '')), '');
  IF v_group = 'cosmetic' AND (v_inj OR si.toxin OR si.vial_size IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: cosmetic_injectable' USING ERRCODE = '22023';
  END IF;
  IF v_none AND (v_number IS NOT NULL OR v_group = 'compounded') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: number_present' USING ERRCODE = '22023';
  END IF;
  IF v_group = 'compounded' AND v_number IS NOT NULL OR public.registration_group(v_number) <> v_group THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: group_number_mismatch' USING ERRCODE = '22023';
  END IF;
  IF v_group = 'compounded' AND public.stock_item_group(si.tenant_id, si.id) IS DISTINCT FROM 'compounded'
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = si.tenant_id AND b.item_id = si.id AND b.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: compounded_has_stock' USING ERRCODE = '55000';
  END IF;
  IF v_group <> 'compounded' AND public.stock_item_group(si.tenant_id, si.id) = 'compounded'
     AND EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id = si.tenant_id AND b.item_id = si.id AND b.quantity > 0) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: compounded_left' USING ERRCODE = '55000';
  END IF;
  BEGIN
    INSERT INTO public.stock_item_profiles (tenant_id, item_id, product_group, injectable, no_pack_number, maker, form, strength, pack_content, command_key, by, "as")
    VALUES (a.tenant_id, si.id, v_group, v_inj, v_none, btrim(p ->> 'maker'), btrim(p ->> 'form'), btrim(p ->> 'strength'), btrim(p ->> 'pack_content'), p_key, a.staff_id, a.role) RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_IDEMPOTENCY_CONFLICT: this key was used' USING ERRCODE = '23505';
  END;
  PERFORM public.audit_append('settings_change', 'stock_item', si.id, 'success', 'stock_item_profile_set');
  RETURN v_id;
END
$$;--> statement-breakpoint
-- stock_item_profile_json: from 0266. P1: the class the number stands for.
CREATE OR REPLACE FUNCTION public.stock_item_profile_json(si public.stock_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('item_id', si.id, 'code', lb.code, 'name', lb.name, 'kind', lb.kind, 'unit', si.unit, 'registration_no', si.registration_no,
      'suggested', public.registration_group(si.registration_no), 'class', public.registration_class(si.registration_no), 'incomplete', public.stock_item_incomplete(si), 'group', x.product_group, 'injectable', coalesce(x.injectable, false),
      'counts_injectable', coalesce(x.injectable, false) OR si.toxin OR si.high_value OR si.vial_size IS NOT NULL, 'no_pack_number', coalesce(x.no_pack_number, false) AND btrim(coalesce(si.registration_no, '')) = '',
      'maker', x.maker, 'form', x.form, 'strength', x.strength, 'pack_content', x.pack_content, 'at', x.at,
      'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = si.tenant_id AND s.id = x.by))
    FROM public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
    LEFT JOIN LATERAL (SELECT y.* FROM public.stock_item_profiles y WHERE y.tenant_id = si.tenant_id AND y.item_id = si.id ORDER BY y.at DESC, y.id DESC LIMIT 1) x ON true
$$;--> statement-breakpoint
-- stock_item_profile_list: from 0253. P3B, P18: the responsible person reads it too; who hands over cosmetics per branch, and whether a pharmacist works there.
CREATE OR REPLACE FUNCTION public.stock_item_profile_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role <> 'facility_head' THEN
    a := public.stock_reader();
  END IF;
  RETURN jsonb_build_object('role', a.role,
    'start', (SELECT jsonb_build_object('starts_on', r.starts_on, 'active', r.active, 'at', r.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = r.tenant_id AND s.id = r.by))
                FROM public.pharmacy_rule_starts r WHERE r.tenant_id = a.tenant_id ORDER BY r.at DESC, r.id DESC LIMIT 1),
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'pharmacist', public.branch_pharmacist(b.tenant_id, b.id, false), 'sipa', public.branch_pharmacist(b.tenant_id, b.id, true),
                                    'cosmetics', public.cosmetic_handover_on(b.tenant_id, b.id), 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY b.name, b.id)
                            FROM public.branches b LEFT JOIN LATERAL (SELECT x.* FROM public.cosmetic_handover_choices x WHERE x.tenant_id = b.tenant_id AND x.branch_id = b.id ORDER BY x.at DESC, x.id DESC LIMIT 1) c ON true
                           WHERE b.tenant_id = a.tenant_id AND (a.role NOT IN ('manager','pharmacist','facility_head') OR b.id = a.branch_id)), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(x.j ORDER BY (x.j ->> 'incomplete') IS NULL, lower(x.j ->> 'name'), x.j ->> 'item_id')
                        FROM (SELECT public.stock_item_profile_json(si) j FROM public.stock_items si JOIN public.catalog_items ci ON ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product'
                               WHERE si.tenant_id = a.tenant_id AND si.active) x), '[]'::jsonb));
END
$$;--> statement-breakpoint
-- pharmacy_dispensing_get: from 0266. P1 class, P3 SIPA of the reader, P19 receiver.
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_get(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor','facility_head','records_officer']);
  d public.dispensings;
  pi public.prescription_items;
  rx public.prescriptions;
BEGIN
  SELECT * INTO d FROM public.dispensings x WHERE x.tenant_id = a.tenant_id AND x.id = p_dispensing;
  IF NOT FOUND OR d.branch_id <> a.branch_id OR NOT public.pharmacy_readable(d.tenant_id, d.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: dispensing not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO pi FROM public.prescription_items x WHERE x.tenant_id = d.tenant_id AND x.id = d.prescription_item_id;
  SELECT * INTO rx FROM public.prescriptions x WHERE x.tenant_id = d.tenant_id AND x.id = pi.prescription_id;
  PERFORM public.audit_append('clinical_read', 'dispensing', d.id, 'success', 'dispensing_viewed');
  RETURN public.pharmacy_dispensing_row(d) || jsonb_build_object(
    'class', (SELECT public.registration_class(si.registration_no) FROM public.stock_items si WHERE si.tenant_id = d.tenant_id AND si.id = d.stock_item_id),
    -- P3: null = fine or not asked; 'own' the reader has no SIPA here today, 'branch' nobody has. sipa_stops: the start date has passed, so the hand-over is refused
    'sipa', CASE WHEN a.role = 'pharmacist' AND d.state IN ('queued','prepared') AND public.dispensing_sipa_needed(d)
                  AND public.pharmacist_sipa(d.tenant_id, a.staff_id, d.branch_id, public.stock_local_date(d.tenant_id, d.branch_id, clock_timestamp())) IS NULL
                 THEN CASE WHEN public.branch_pharmacist(d.tenant_id, d.branch_id, true) THEN 'own' ELSE 'branch' END END,
    'sipa_stops', public.pharmacy_rules_on(d.tenant_id, d.branch_id, clock_timestamp()),
    'receiver', CASE WHEN d.received_by_name IS NOT NULL THEN jsonb_build_object('name', d.received_by_name, 'relation', d.received_by_relation) END,
    'birth_date', (SELECT pt.birth_date FROM public.patients pt WHERE pt.tenant_id = d.tenant_id AND pt.id = d.patient_id),
    'cautions', public.exam_cautions(d.tenant_id, d.patient_id),
    -- never: no answer anywhere; unknown: only "Tidak tahu"; asked: an answer (an allergy, or that there is none)
    'allergy_history', (SELECT CASE WHEN bool_or(lower(btrim(f.value)) <> 'tidak tahu') THEN 'asked' WHEN count(*) > 0 THEN 'unknown' ELSE 'never' END
                          FROM public.intake_facts f LEFT JOIN public.intakes i ON i.tenant_id = f.tenant_id AND i.id = f.intake_id
                         WHERE f.tenant_id = d.tenant_id AND f.kind = 'allergy' AND (f.intake_id IS NULL OR i.state = 'sent')
                           AND f.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id)))),
    'prescription', CASE WHEN rx.id IS NOT NULL THEN jsonb_build_object('id', rx.id, 'state', rx.state, 'is_acute', rx.is_acute, 'signed_at', rx.signed_at,
      'valid_until', rx.valid_until, 'prescriber', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = rx.tenant_id AND s.id = rx.prescriber_staff_id),
      'signa', pi.signa, 'kfa_code', pi.kfa_code, 'item_id', pi.id, 'quantity', pi.quantity, 'repeats', pi.repeats, 'supply_days', pi.supply_days,
      'handed', (SELECT coalesce(sum(x.quantity), 0) FROM public.dispensings x WHERE x.tenant_id = d.tenant_id AND x.prescription_item_id = pi.id AND x.state = 'handed')) END,
    'compounding', (SELECT jsonb_build_object('batch_no', b.batch_no, 'use_by', m.use_by, 'storage', m.storage, 'at', m.at, 'quantity', m.quantity, 'ingredients', m.ingredients,
                              'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.by), 'hand_by', public.stock_local_date(m.tenant_id, m.branch_id, m.at) + public.compounding_wait_days(d.external_use))
                      FROM public.dispensing_compounding(d) m JOIN public.stock_batches b ON b.tenant_id = m.tenant_id AND b.id = m.batch_id),
    'compounding_old', d.state IN ('queued','prepared') AND (public.dispensing_compounding(d)).id IS NULL
      AND EXISTS (SELECT 1 FROM public.medicine_compoundings m WHERE m.tenant_id = d.tenant_id AND m.dispensing_id = d.id),
    'splits', coalesce((SELECT jsonb_agg(jsonb_build_object('at', s.at, 'before', s.quantity_before, 'now', s.quantity_now, 'paid', s.rest_dispensing_id IS NOT NULL) ORDER BY s.at, s.id)
                          FROM public.dispensing_splits s WHERE s.tenant_id = d.tenant_id AND s.dispensing_id = d.id), '[]'::jsonb),
    'checks', d.checks, 'exception_note', d.exception_note, 'cancel_reason', d.cancel_reason,
    'handed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = d.tenant_id AND s.id = d.handed_by),
    'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'batch_no', b.batch_no, 'expiry', b.expiry, 'quantity', l.quantity) ORDER BY b.expiry, l.batch_id)
                           FROM public.dispensing_lines l JOIN public.stock_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id
                          WHERE l.tenant_id = d.tenant_id AND l.dispensing_id = d.id), '[]'::jsonb));
END
$function$;
