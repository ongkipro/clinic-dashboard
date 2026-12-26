-- 0374_product_refill_list: x-b-growth
-- Daftar Isi Ulang: a handed cosmetic that is about to run out becomes a follow-up task (rule product_refill, its source is the handover). The same
-- conditions as the message of 0246: days of supply set, never a prescription item, a medicine or a device, not returned, not bought again, and
-- promotion allowed. In a scan of its own; a message queued for the same handover stops the task. A task closes by itself when the product is bought again.
ALTER TABLE public.followups DROP CONSTRAINT followups_check;--> statement-breakpoint
ALTER TABLE public.followups ADD CONSTRAINT followups_check CHECK (((state = ANY (ARRAY['open'::text, 'done'::text, 'dismissed'::text])) AND ((((((((((((rule_code = 'control_due'::text) AND (source_kind = 'consultation_control'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'package_stage'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'package_expiry'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'instalment_locked'::text) AND (source_kind = 'instalment_row'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'receivable'::text) AND (source_kind = 'receivable'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'plan_unselected'::text) AND (source_kind = 'care_plan'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'no_show'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'dormant'::text) AND (source_kind = 'patient'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'reschedule_request'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'survey_low'::text) AND (source_kind = 'survey'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'recall'::text) AND (source_kind = 'treatment_execution'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'cs'::text))) AND (step ~ '^[a-z0-9_]{1,40}$'::text) AND ((snooze_count >= 0) AND (snooze_count <= 50)) AND (due_on >= original_due_on) AND ((assignee_staff_id IS NULL) = (assigned_at IS NULL)) AND ((state = 'open'::text) = (closed_at IS NULL)) AND ((state = 'open'::text) = (outcome IS NULL)) AND ((closed_by IS NULL) = (closed_as IS NULL)) AND ((outcome_note IS NULL) OR ((length(btrim(outcome_note)) >= 3) AND (length(btrim(outcome_note)) <= 500))) AND ((state <> 'done'::text) OR ((outcome = ANY (ARRAY['dihubungi'::text, 'jadwal_dibuat'::text, 'sudah_bayar'::text, 'tidak_tertarik'::text, 'tidak_merespons'::text, 'lainnya'::text])) AND (closed_by IS NOT NULL) AND ((outcome <> 'lainnya'::text) OR (outcome_note IS NOT NULL)))) AND ((state <> 'dismissed'::text) OR ((outcome = 'diganti'::text) AND (closed_by IS NULL)) OR ((outcome = 'dilewati'::text) AND (closed_by IS NOT NULL) AND (outcome_note IS NOT NULL)))));--> statement-breakpoint
CREATE FUNCTION public.product_refill_line(p_tenant uuid, p_dispensing uuid, OUT product text, OUT handed_on date, OUT ends_on date, OUT days integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  -- one handover: the product, the day, and the day it is estimated to run out (the days of supply in force on the day of handover, for each unit: 0246)
  SELECT lb.name, h.d, h.d + s.n, s.n
    FROM public.dispensings d
    JOIN public.branches b ON b.tenant_id = d.tenant_id AND b.id = d.branch_id
    JOIN public.stock_items si ON si.tenant_id = d.tenant_id AND si.id = d.stock_item_id
    CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
    CROSS JOIN LATERAL (SELECT (d.handed_at AT TIME ZONE b.timezone)::date AS d) h
    CROSS JOIN LATERAL (SELECT x.days FROM public.stock_refill_days x WHERE x.tenant_id = d.tenant_id AND x.item_id = d.stock_item_id AND x.at <= d.handed_at
                         ORDER BY x.at DESC, x.id DESC LIMIT 1) r
    CROSS JOIN LATERAL (SELECT least(floor(r.days * d.quantity), 3650)::integer AS n) s
   WHERE d.tenant_id = p_tenant AND d.id = p_dispensing AND d.state = 'handed' AND d.prescription_item_id IS NULL AND d.patient_id IS NOT NULL AND r.days IS NOT NULL
     AND public.stock_item_refillable(si)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_refill_line(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.product_refill_open(p_tenant uuid, p_dispensing uuid) RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  -- still worth a word: kept, not bought again since (and kept), promotion allowed, and no message made for the same handover
  SELECT EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = p_tenant AND d.id = p_dispensing
    AND NOT EXISTS (SELECT 1 FROM public.refunds r WHERE r.tenant_id = d.tenant_id AND r.state = 'paid' AND r.returned_quantity IS NOT NULL AND r.invoice_line_id = d.invoice_line_id)
    AND NOT EXISTS (SELECT 1 FROM public.dispensings d2 WHERE d2.tenant_id = d.tenant_id AND d2.stock_item_id = d.stock_item_id AND d2.state = 'handed'
                       AND d2.patient_id = ANY (public.patient_cluster(d.tenant_id, public.patient_canonical(d.tenant_id, d.patient_id))) AND (d2.handed_at, d2.id) > (d.handed_at, d.id)
                       AND NOT EXISTS (SELECT 1 FROM public.refunds r2 WHERE r2.tenant_id = d2.tenant_id AND r2.state = 'paid' AND r2.returned_quantity IS NOT NULL AND r2.invoice_line_id = d2.invoice_line_id))
    AND NOT EXISTS (SELECT 1 FROM public.automation_occurrences x LEFT JOIN public.outbound_messages m ON m.tenant_id = x.tenant_id AND m.id = x.outbound_id
                     WHERE x.tenant_id = d.tenant_id AND x.scenario = 'isi_ulang' AND x.source_id = d.id AND x.state = 'queued' AND coalesce(m.state, 'queued') NOT IN ('skipped','failed'))
    AND public.promo_allowed(d.tenant_id, d.patient_id))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_refill_open(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.product_refill_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL::date) RETURNS integer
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
              AND EXISTS (SELECT 1 FROM public.stock_refill_days x WHERE x.tenant_id = d.tenant_id AND x.item_id = d.stock_item_id AND x.days IS NOT NULL)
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
REVOKE ALL ON FUNCTION public.product_refill_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.product_refill_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.dispensings_refill_done() RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
BEGIN
  -- bought again: the open task of an earlier handover of the same product is done with
  UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = clock_timestamp(), updated_at = clock_timestamp()
   WHERE f.tenant_id = NEW.tenant_id AND f.rule_code = 'product_refill' AND f.state = 'open' AND f.source_id <> NEW.id
     AND f.patient_id = ANY (public.patient_cluster(NEW.tenant_id, public.patient_canonical(NEW.tenant_id, NEW.patient_id)))
     AND EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = f.tenant_id AND d.id = f.source_id AND d.stock_item_id = NEW.stock_item_id);
  RETURN NULL;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.dispensings_refill_done() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER dispensings_refill_done AFTER UPDATE OF state ON public.dispensings FOR EACH ROW WHEN (NEW.state = 'handed' AND OLD.state <> 'handed' AND NEW.patient_id IS NOT NULL) EXECUTE FUNCTION public.dispensings_refill_done();--> statement-breakpoint
ALTER TABLE public.dispensings ENABLE ALWAYS TRIGGER dispensings_refill_done;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_json(f followups, p_role text, p_today date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
  WITH m AS (
    SELECT public.promo_allowed(f.tenant_id, f.patient_id) AS consent),
  v AS (
    SELECT m.consent, (p_role IN ('owner','central_cs','manager','bc','finance') OR p_role = 'marketing' AND m.consent) AS identity FROM m)
  SELECT jsonb_build_object(
    'id', f.id, 'branch_id', f.branch_id, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = f.tenant_id AND b.id = f.branch_id),
    'rule_code', f.rule_code, 'source_kind', f.source_kind, 'source_id', CASE WHEN v.identity THEN f.source_id END, 'step', f.step,
    'role_queue', f.role_queue, 'assignee_staff_id', f.assignee_staff_id,
    'assignee_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = f.tenant_id AND s.id = f.assignee_staff_id),
    'patient_id', CASE WHEN v.identity OR p_role = 'auditor' THEN f.patient_id END,
    'patient_name', CASE WHEN v.identity THEN (SELECT pt.full_name FROM public.patients pt WHERE pt.tenant_id = f.tenant_id AND pt.id = f.patient_id) END,
    'patient_mrn', CASE WHEN v.identity THEN (SELECT pt.mrn FROM public.patients pt WHERE pt.tenant_id = f.tenant_id AND pt.id = f.patient_id)
                        WHEN p_role = 'auditor' THEN (SELECT '***' || right(pt.mrn, 3) FROM public.patients pt WHERE pt.tenant_id = f.tenant_id AND pt.id = f.patient_id) END,
    'consent_masked', NOT v.identity, 'promo_blocked', f.rule_code IN ('dormant','product_refill') AND NOT v.consent,
    'refill', CASE WHEN f.rule_code = 'product_refill' AND v.identity THEN (SELECT to_jsonb(g) - 'days' FROM public.product_refill_line(f.tenant_id, f.source_id) g) END,
    'original_due_on', f.original_due_on, 'due_on', f.due_on, 'snooze_count', f.snooze_count,
    'due_today', f.state = 'open' AND f.due_on = p_today, 'overdue', f.state = 'open' AND f.due_on < p_today,
    'state', f.state, 'outcome', f.outcome,
    'outcome_note', CASE WHEN p_role IN ('owner','central_cs','manager','bc','finance') THEN f.outcome_note END,
    'closed_at', f.closed_at, 'created_at', f.created_at)
  FROM v
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_list(p_filter text, p_scope text, p_rule text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','bc','finance','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read follow-ups' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_filter, 'open') NOT IN ('all','open','due_today','overdue','done','dismissed') OR coalesce(p_scope, 'all') NOT IN ('all','mine','unassigned')
     OR p_rule IS NOT NULL AND p_rule NOT IN ('control_due','package_stage','package_expiry','instalment_locked','receivable','plan_unselected','no_show','dormant','reschedule_request','survey_low','recall','product_refill') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role IN ('central_cs','manager','bc'), 'now', v_now,
    'followups', coalesce((SELECT jsonb_agg(public.followup_json(f, a.role, public.followup_branch_today(f.tenant_id, f.branch_id, v_now)) ORDER BY f.due_on, f.id)
      FROM (SELECT * FROM public.followups f
             WHERE f.tenant_id = a.tenant_id AND public.followups_readable(f.tenant_id, f.branch_id, f.rule_code, f.role_queue, f.assignee_staff_id)
               AND (a.branch_id IS NULL OR f.branch_id = a.branch_id)
               AND (p_rule IS NULL OR f.rule_code = p_rule)
               AND (f.rule_code <> 'recall' OR coalesce(p_filter, 'open') NOT IN ('open','due_today','overdue') OR NOT EXISTS (
                     SELECT 1 FROM public.appointments ap WHERE ap.tenant_id = f.tenant_id AND ap.state IN ('booked','confirmed') AND ap.starts_at > v_now
                        AND ap.patient_id = ANY (public.patient_cluster(f.tenant_id, public.patient_canonical(f.tenant_id, f.patient_id)))))
               AND CASE coalesce(p_filter, 'open')
                     WHEN 'all' THEN true WHEN 'done' THEN f.state = 'done' WHEN 'dismissed' THEN f.state = 'dismissed'
                     WHEN 'open' THEN f.state = 'open'
                     WHEN 'due_today' THEN f.state = 'open' AND f.due_on = public.followup_branch_today(f.tenant_id, f.branch_id, v_now)
                     ELSE f.state = 'open' AND f.due_on < public.followup_branch_today(f.tenant_id, f.branch_id, v_now) END
               AND CASE coalesce(p_scope, 'all') WHEN 'mine' THEN f.assignee_staff_id = a.staff_id WHEN 'unassigned' THEN f.assignee_staff_id IS NULL ELSE true END
             ORDER BY f.due_on, f.id LIMIT 200) f), '[]'::jsonb));
END
$$;--> statement-breakpoint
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
  v_patient := public.patient_canonical(f.tenant_id, f.patient_id);
  SELECT c.value INTO v_phone FROM public.contact_points c WHERE c.tenant_id = f.tenant_id AND c.patient_id = v_patient AND c.kind = 'phone' AND c.is_primary LIMIT 1;
  PERFORM public.audit_append('clinical_read', 'patient', v_patient, 'success', 'followup_phone_shown', NULL, f.id);
  RETURN v_phone;
END
$$;--> statement-breakpoint
CREATE FUNCTION public.product_refill_due(p_patient uuid) RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
-- For the counter: which products of this patient are about to run out, from the open tasks. Nothing without consent to promotion.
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
   WHERE g.ends_on IS NOT NULL AND f.tenant_id = a.tenant_id AND f.rule_code = 'product_refill' AND f.state = 'open' AND f.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_refill_due(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.product_refill_due(uuid) TO clinic_app;
