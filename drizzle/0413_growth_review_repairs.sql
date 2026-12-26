-- 0413_growth_review_repairs: x-b-growth
-- Outside review of 0366, 0374 and 0377. Replaced bodies only, one new trigger on refunds. No table changes.
-- lead_day_recap: a manager also reads what the own BC did with a lead without a branch; a branch in the header only where the counts are of that branch;
--   a lead that was cleared (on request or by time) is nobody's lost lead.
-- product_refill_*: a returned product ends the task at once, an item that is no longer a refillable cosmetic too; the scan does not look at old handovers again.
-- patient_source_*: a merged patient has one answer; an online booking after the first visit is not the source; the lead must be of this patient.

CREATE OR REPLACE FUNCTION public.lead_day_recap() RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
-- Rekap Hari Ini: counts of one day per person, no names of leads. CS and BC read their own row, a manager the leads of the own branch, the owner all.
-- By name, never by number: a report of the day, not a ranking.
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
  v_zone text;
  v_day date;
  v_from timestamptz;
  v_to timestamptz;
BEGIN
  a := public.lead_reader();
  IF a.role NOT IN ('owner','central_cs','bc','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the daily counts' USING ERRCODE = '42501';
  END IF;
  v_day := public.followup_branch_today(a.tenant_id, a.branch_id, v_now);
  v_zone := coalesce((SELECT b.timezone FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = a.branch_id), 'Asia/Jakarta');
  v_from := v_day::timestamp AT TIME ZONE v_zone;
  v_to := (v_day + 1)::timestamp AT TIME ZONE v_zone;
  RETURN jsonb_build_object('role', a.role, 'day', v_day,
    -- 0413: only a manager's counts are of one branch
    'branch_name', (SELECT b.name FROM public.branches b WHERE a.role = 'manager' AND b.tenant_id = a.tenant_id AND b.id = a.branch_id),
    'people', coalesce((WITH facts AS (
        SELECT e.actor_id, e.lead_id, CASE WHEN e.kind = 'created' THEN 'created' ELSE e.to_stage END AS fact, NULL::text AS result
          FROM public.lead_events e
         WHERE e.tenant_id = a.tenant_id AND e.created_at >= v_from AND e.created_at < v_to AND e.kind IN ('created','stage_changed')
           -- 0413: a clearing, on request or by time, moves the lead at the moment it is decided
           AND NOT EXISTS (SELECT 1 FROM public.leads cl JOIN public.contact_clearings k ON k.tenant_id = cl.tenant_id AND k.id = cl.clearing_id
                            WHERE cl.tenant_id = e.tenant_id AND cl.id = e.lead_id AND e.to_stage = 'lost' AND k.decided_at = e.created_at)
        UNION ALL
        SELECT c.actor_id, c.lead_id, 'contacted', c.result FROM public.lead_contacts c
         WHERE c.tenant_id = a.tenant_id AND c.created_at >= v_from AND c.created_at < v_to),
      seen AS (
        SELECT f.* FROM facts f JOIN public.leads l ON l.tenant_id = a.tenant_id AND l.id = f.lead_id
         WHERE CASE a.role WHEN 'owner' THEN true WHEN 'manager' THEN l.branch_id = a.branch_id OR l.branch_id IS NULL AND EXISTS ( -- 0413: a lead without a branch, by who works here
                             SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = a.tenant_id AND sb.staff_id = f.actor_id AND sb.branch_id = a.branch_id)
                          
                           ELSE f.actor_id = a.staff_id END),
      people AS (SELECT DISTINCT s.actor_id FROM seen s UNION SELECT a.staff_id WHERE a.role IN ('central_cs','bc'))
      SELECT jsonb_agg(jsonb_build_object('staff_id', p.actor_id, 'name', st.display_name, 'created', n.created, 'contacted', n.contacted, 'answered', n.answered,
                 'no_answer', n.no_answer, 'call_again', n.call_again, 'booked', n.booked, 'arrived', n.arrived, 'converted', n.converted, 'lost', n.lost) ORDER BY st.display_name, p.actor_id)
        FROM people p JOIN public.staff st ON st.tenant_id = a.tenant_id AND st.id = p.actor_id
        CROSS JOIN LATERAL (SELECT count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'created') AS created, count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'contacted') AS contacted,
            count(*) FILTER (WHERE s.result = 'dijawab') AS answered, count(*) FILTER (WHERE s.result = 'tidak_merespons') AS no_answer,
            count(*) FILTER (WHERE s.result = 'minta_dihubungi_lagi') AS call_again,
            count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'booked') AS booked, count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'arrived') AS arrived,
            count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'converted') AS converted, count(DISTINCT s.lead_id) FILTER (WHERE s.fact = 'lost') AS lost
          FROM seen s WHERE s.actor_id = p.actor_id) n), '[]'::jsonb));
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.product_refill_open(p_tenant uuid, p_dispensing uuid) RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  -- still worth a word: kept, not bought again since (and kept), promotion allowed, and no message made for the same handover
  SELECT EXISTS (SELECT 1 FROM public.dispensings d JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
   WHERE d.tenant_id = p_tenant AND d.id = p_dispensing AND d.state = 'handed' AND d.prescription_item_id IS NULL AND public.stock_item_refillable(si) -- 0413
    AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.state = 'paid' AND r.returned_quantity IS NOT NULL AND r.invoice_line_id = d.invoice_line_id)
    AND NOT EXISTS (SELECT 1 FROM public.dispensings d2 WHERE d2.tenant_id = d.tenant_id AND d2.stock_item_id = d.stock_item_id AND d2.state = 'handed'
                       AND d2.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id))) AND (d2.handed_at, d2.id) > (d.handed_at, d.id)
                       AND NOT EXISTS (SELECT 1 FROM public.refunds r2 WHERE r2.tenant_id = d2.tenant_id AND r2.state = 'paid' AND r2.returned_quantity IS NOT NULL AND r2.invoice_line_id = d2.invoice_line_id))
    AND NOT EXISTS (SELECT 1 FROM public.automation_occurrences x LEFT JOIN public.outbound_messages m ON m.tenant_id = x.tenant_id AND m.id = x.outbound_id
                     WHERE x.tenant_id = d.tenant_id AND x.scenario = 'isi_ulang' AND x.source_id = d.id AND x.state = 'queued' AND coalesce(m.state, 'queued') NOT IN ('skipped','failed'))
    AND public.promo_allowed(d.tenant_id, d.patient_id))
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.product_refill_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date) RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
 SET lock_timeout TO '15s'
AS $$
DECLARE
  c record;
  g record;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_k integer;
  v_wait integer;
  v_due date;
  v_bc boolean;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'product_refill_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended')) THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
   WHERE f.tenant_id = p_tenant AND f.rule_code = 'product_refill' AND f.state = 'open' AND NOT public.product_refill_open(p_tenant, f.source_id);
  v_k := (public.followup_setting(p_tenant, 'SET-19', v_now) ->> 'isi_ulang')::integer;
  -- where the clinic lets WhatsApp say it, the message goes first and the task comes the day after, only when there was none
  v_wait := CASE WHEN v_k IS NOT NULL AND public.campaign_gate_open(p_tenant) THEN 1 ELSE 0 END;
  v_k := coalesce(v_k, 7); -- the message is switched off: the list still works, a week ahead
  FOR c IN SELECT d.id, d.branch_id, d.patient_id, d.invoice_line_id FROM public.dispensings d
            WHERE d.tenant_id = p_tenant AND d.state = 'handed' AND d.prescription_item_id IS NULL AND d.patient_id IS NOT NULL
              AND EXISTS (SELECT 1 FROM public.stock_refill_days x WHERE x.tenant_id = d.tenant_id AND x.item_id = d.stock_item_id AND x.days IS NOT NULL
                            -- 0413: a supply that ended more than a month ago (and two days for the time zones) is not looked at again
                            AND d.handed_at > coalesce(p_today::timestamptz, v_now) - make_interval(days => least(ceil(x.days * d.quantity), 3650)::integer + 32))
              AND NOT EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = d.tenant_id AND f.rule_code = 'product_refill' AND f.source_id = d.id)
            ORDER BY d.handed_at, d.id LOOP
    SELECT * INTO g FROM public.product_refill_line(p_tenant, c.id);
    CONTINUE WHEN g.ends_on IS NULL;
    v_today := coalesce(p_today, public.followup_branch_today(p_tenant, c.branch_id, v_now));
    -- a supply shorter than the notice: halfway through it, never on the day of the sale; a month after the end nobody is asked any more
    v_due := g.handed_on + greatest(g.days - v_k, (g.days + 1) / 2, 1) + v_wait;
    CONTINUE WHEN v_today < v_due OR v_today > g.ends_on + 30;
    CONTINUE WHEN NOT public.product_refill_open(p_tenant, c.id);
    -- the BC of the branch; a branch without one leaves it to central CS
    v_bc := EXISTS (SELECT 1 FROM public.staff_branches sb JOIN public.staff s ON s.tenant_id = sb.tenant_id AND s.id = sb.staff_id
                      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                     WHERE sb.tenant_id = p_tenant AND sb.branch_id = c.branch_id AND sb.role = 'bc' AND m.effective_from <= v_now AND (m.effective_to IS NULL OR m.effective_to > v_now));
    v_n := v_n + public.followup_create(p_tenant, c.branch_id, c.patient_id, 'product_refill', 'dispensing', c.id, 'refill', CASE WHEN v_bc THEN 'bc' ELSE 'cs' END,
      CASE WHEN v_bc THEN public.followup_guiding_bc(p_tenant, c.patient_id, (SELECT l.invoice_id FROM public.invoice_lines l WHERE l.tenant_id = p_tenant AND l.id = c.invoice_line_id), NULL, c.branch_id, v_now) END,
      greatest(v_due, v_today), v_now);
  END LOOP;
  RETURN v_n;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_phone_show(p_followup uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  f public.followups;
  v_patient uuid;
  v_phone text;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
  IF a.role NOT IN ('central_cs','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not show the number' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO f FROM public.followups x WHERE x.tenant_id = a.tenant_id AND x.id = p_followup AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
     AND public.followups_readable(x.tenant_id, x.branch_id, x.rule_code, x.role_queue, x.assignee_staff_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: follow-up not found' USING ERRCODE = 'P0002';
  END IF;
  IF f.state <> 'open' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: followup_closed' USING ERRCODE = '55000';
  END IF;
  IF f.assignee_staff_id IS DISTINCT FROM a.staff_id AND NOT (f.assignee_staff_id IS NULL AND f.role_queue = CASE a.role WHEN 'bc' THEN 'bc' ELSE 'cs' END) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: followup_not_own' USING ERRCODE = '42501';
  END IF;
  IF f.rule_code IN ('dormant','product_refill') AND NOT public.promo_allowed(f.tenant_id, f.patient_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: promo_blocked' USING ERRCODE = '42501';
  END IF;
  IF f.rule_code = 'product_refill' AND NOT public.product_refill_open(f.tenant_id, f.source_id) THEN -- 0413: returned, bought again or told by message since
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: followup_closed' USING ERRCODE = '55000';
  END IF;
  v_patient := public.patient_canonical(f.tenant_id, f.patient_id);
  SELECT c.value INTO v_phone FROM public.contact_points c WHERE c.tenant_id = f.tenant_id AND c.patient_id = v_patient AND c.kind = 'phone' AND c.is_primary LIMIT 1;
  PERFORM public.audit_append('clinical_read', 'patient', v_patient, 'success', 'followup_phone_shown', NULL, f.id);
  RETURN v_phone;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.product_refill_due(p_patient uuid) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
-- For the counter of any branch, since a patient belongs to the clinic: which products of this patient are about to run out, from the open tasks. Nothing without consent to promotion.
DECLARE
  a record;
  v_patient uuid;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('fo_cashier','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read refills' USING ERRCODE = '42501';
  END IF;
  SELECT public.patient_canonical(p.tenant_id, p.id) INTO v_patient FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = p_patient;
  IF v_patient IS NULL OR NOT public.promo_allowed(a.tenant_id, v_patient) THEN
    RETURN '[]'::jsonb;
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('product', g.product, 'ends_on', g.ends_on) ORDER BY g.ends_on, g.product)
    FROM public.followups f CROSS JOIN LATERAL public.product_refill_line(f.tenant_id, f.source_id) g
   WHERE g.ends_on IS NOT NULL AND f.tenant_id = a.tenant_id AND f.rule_code = 'product_refill' AND f.state = 'open' AND f.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
     AND public.product_refill_open(f.tenant_id, f.source_id)), '[]'::jsonb);
END $$;--> statement-breakpoint
CREATE FUNCTION public.refunds_refill_done() RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  -- the product came back: the open task of its handover is done with (as dispensings_refill_done when it is bought again)
  UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE f.tenant_id = NEW.tenant_id AND f.rule_code = 'product_refill' AND f.state = 'open'
     AND f.source_id IN (SELECT d.id FROM public.dispensings d WHERE d.tenant_id = NEW.tenant_id AND d.invoice_line_id = NEW.invoice_line_id);
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refunds_refill_done() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER refunds_refill_done AFTER INSERT OR UPDATE OF state ON public.refunds FOR EACH ROW WHEN (NEW.state = 'paid' AND NEW.returned_quantity IS NOT NULL) EXECUTE FUNCTION public.refunds_refill_done();--> statement-breakpoint
ALTER TABLE public.refunds ENABLE ALWAYS TRIGGER refunds_refill_done;--> statement-breakpoint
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
      WHERE l.created_at <= coalesce((SELECT min(v.checked_in_at) FROM public.visits v WHERE v.tenant_id = p_tenant AND v.patient_id = ANY (c.ids)), 'infinity') ORDER BY l.created_at, l.id LIMIT 1)
    UNION ALL
    (SELECT CASE f.source WHEN 'situs-instagram' THEN 'instagram' WHEN 'situs-tiktok' THEN 'tiktok' WHEN 'situs-google' THEN 'google' WHEN 'situs-iklan' THEN 'ads' ELSE 'website' END, 'booking', 3
       FROM (SELECT ap.channel, ap.source, ap.created_at FROM c JOIN public.appointments ap ON ap.tenant_id = p_tenant AND ap.patient_id = ANY (c.ids) ORDER BY ap.created_at, ap.id LIMIT 1) f
      WHERE f.channel = 'online' AND f.source LIKE 'situs%'
        -- 0413: a patient who was here before the booking did not come by it
        AND f.created_at <= coalesce((SELECT min(v.checked_in_at) FROM c JOIN public.visits v ON v.tenant_id = p_tenant AND v.patient_id = ANY (c.ids)), 'infinity'))) x
   ORDER BY x.o LIMIT 1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_source_record(p_key text, p jsonb) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  r public.patient_sources;
  v_patient uuid;
  v_ids uuid[];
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
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'patient_id' - 'lead_id' - 'source' <> '{}'::jsonb OR p ->> 'patient_id' IS NULL OR NOT p ? 'source'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p - 'source') e WHERE e.value IS NOT NULL AND e.value !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$')
     OR (p ->> 'source') NOT IN ('whatsapp','walk_in','phone','instagram','tiktok','google','website','referral','ads','other') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: patient_source' USING ERRCODE = '22023';
  END IF;
  v_source := p ->> 'source';
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'patient_id')::uuid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, (p ->> 'patient_id')::uuid);
  v_ids := public.patient_cluster(a.tenant_id, v_patient); -- 0413: a merged patient is one person
  IF p ->> 'lead_id' IS NOT NULL THEN -- the lead the form was filled from; only CS Pusat registers from a lead
    PERFORM 1 FROM public.leads l WHERE l.tenant_id = a.tenant_id AND l.id = (p ->> 'lead_id')::uuid AND a.role = 'central_cs' AND (a.branch_id IS NULL OR l.branch_id IS NULL OR l.branch_id = a.branch_id)
       AND (l.patient_id IS NULL OR l.patient_id = ANY (v_ids));
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: lead not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = ANY (v_ids) ORDER BY x.id FOR UPDATE;
  SELECT * INTO r FROM public.patient_sources x WHERE x.tenant_id = a.tenant_id AND x.patient_id = ANY (v_ids) AND x.state = 'active'
   ORDER BY (x.patient_id <> v_patient), x.recorded_at DESC LIMIT 1;
  IF r.id IS NOT NULL THEN
    IF r.source = v_source THEN
      RETURN r.id;
    END IF;
    UPDATE public.patient_sources SET state = 'superseded', superseded_at = clock_timestamp() WHERE tenant_id = r.tenant_id AND patient_id = ANY (v_ids) AND state = 'active';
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
$$;
