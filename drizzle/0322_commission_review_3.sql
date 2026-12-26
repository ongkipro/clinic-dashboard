-- 0322_commission_review_3: r-commission. Repairs after the second look of the outside review. Expand-only: five bodies replaced, nothing recalculated.
-- 1. commission_patient_merged: the undo of a merge no longer names the new-patient staff of a bill nobody has paid; the first payment names them.
-- 2. commission_exit_receivables: the debt of somebody who left is found by the batch sent in last, not by the latest month.
-- 3. commission_batch_pay: a paid batch refuses a repeat with other tax amounts, also with none.
-- 4. commission_rule_decide, commission_rule_versions_guard: ending a rule never brings an older value back, the value that runs until a planned one can be
--    ended, and a rule for the same sales waits until it is.

CREATE OR REPLACE FUNCTION public.commission_patient_merged()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_line uuid;
  r record;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.undone_at IS NOT DISTINCT FROM OLD.undone_at THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF TG_OP = 'UPDATE' THEN -- 0293: apart again, each bill is judged on its own patient; 0304: also of another patient still merged into the same one
    FOR r IN SELECT l.id, i.id AS invoice, i.sold_branch_id, i.issued_at, public.commission_new_patient_staff(i.tenant_id, i.id) AS staff
               FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
              WHERE i.tenant_id = NEW.tenant_id AND i.patient_id = ANY (public.patient_cluster(NEW.tenant_id, NEW.survivor_id) || NEW.merged_id) AND i.state = 'issued' AND i.visit_id IS NOT NULL
                AND i.issued_at >= public.commission_earned_from()
                AND public.commission_line_basis(i.tenant_id, l.id) > 0 ORDER BY l.id LOOP -- 0322: a bill without money names nobody yet; its first payment does
      PERFORM public.commission_contribution(NEW.tenant_id, r.sold_branch_id, r.staff, 'new_patient', 'invoice_line', r.id, r.id, r.issued_at);
    END LOOP;
  END IF;
  FOR v_line IN SELECT DISTINCT c.invoice_line_id FROM public.commission_contributions c JOIN public.invoice_lines l ON l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id
                  JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
                 WHERE c.tenant_id = NEW.tenant_id AND c.contribution_type = 'new_patient' AND i.issued_at >= public.commission_earned_from()
                   AND i.patient_id = ANY (public.patient_cluster(NEW.tenant_id, NEW.survivor_id) || NEW.merged_id) ORDER BY 1 LOOP
    PERFORM public.commission_line_sync(NEW.tenant_id, v_line, 'patient_merge', 'patient_merge', NEW.id);
  END LOOP;
  RETURN NULL;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_exit_receivables(p_tenant uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  UPDATE public.staff_commission_receivables r SET state = 'settled', closed_as = 'recovered', decision_reason = 'Lunas dari potongan komisi', decided_at = clock_timestamp()
   WHERE r.tenant_id = p_tenant AND r.state = 'open' AND NOT EXISTS (SELECT 1 FROM public.commission_debt(r.tenant_id, r.staff_id))
     AND NOT EXISTS (SELECT 1 FROM public.payout_batch_lines l JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id AND b.state <> 'paid'
                      WHERE l.tenant_id = r.tenant_id AND l.staff_id = r.staff_id);
  INSERT INTO public.staff_commission_receivables (tenant_id, staff_id, source_batch_line_id, amount)
  SELECT l.tenant_id, l.staff_id, l.id, d.amount
    FROM public.payout_batch_lines l
    JOIN public.payout_batches b ON b.tenant_id = l.tenant_id AND b.id = l.batch_id AND b.state = 'paid'
    JOIN public.staff s ON s.tenant_id = l.tenant_id AND s.id = l.staff_id
    JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   CROSS JOIN LATERAL (SELECT sum(q.amount)::bigint AS amount FROM public.commission_debt(l.tenant_id, l.staff_id) q) d
   WHERE l.tenant_id = p_tenant AND l.carry_forward_out > 0 AND d.amount > 0 AND m.effective_to IS NOT NULL AND m.effective_to <= clock_timestamp()
     -- 0322: the batch sent in last, not the one of the latest month (a month can be opened late), and none of this person still waits
     AND b.submitted_at = (SELECT max(b2.submitted_at) FROM public.payout_batch_lines l2 JOIN public.payout_batches b2 ON b2.tenant_id = l2.tenant_id AND b2.id = l2.batch_id
                            WHERE l2.tenant_id = l.tenant_id AND l2.staff_id = l.staff_id)
     AND NOT EXISTS (SELECT 1 FROM public.payout_batch_lines l3 JOIN public.payout_batches b3 ON b3.tenant_id = l3.tenant_id AND b3.id = l3.batch_id AND b3.state <> 'paid'
                      WHERE l3.tenant_id = l.tenant_id AND l3.staff_id = l.staff_id)
     AND NOT EXISTS (SELECT 1 FROM public.staff_commission_receivables r WHERE r.tenant_id = l.tenant_id AND r.staff_id = l.staff_id AND r.state = 'open')
  ON CONFLICT (tenant_id, source_batch_line_id) DO NOTHING;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_batch_pay(p_batch uuid, p_method text, p_taxes jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  b public.payout_batches;
  v_taxes jsonb := coalesce(p_taxes, '{}'::jsonb);
BEGIN
  SELECT * INTO b FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.id = p_batch FOR UPDATE;
  IF b.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: batch not found' USING ERRCODE = 'P0002';
  END IF;
  IF jsonb_typeof(v_taxes) <> 'object' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
  END IF;
  IF b.state = 'approved' THEN
    PERFORM public.feature_gate_lock('commission_tax_withheld');
    IF public.feature_gate_open('commission_tax_withheld') THEN
      IF EXISTS (SELECT 1 FROM public.payout_batch_lines l WHERE l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.net_payable > 0 AND NOT v_taxes ? l.staff_id::text) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_missing' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (SELECT 1 FROM jsonb_each_text(v_taxes) t LEFT JOIN public.payout_batch_lines l ON l.tenant_id = b.tenant_id AND l.batch_id = b.id AND l.staff_id::text = t.key AND l.net_payable > 0
                  WHERE CASE WHEN l.id IS NULL OR coalesce(t.value, '') !~ '^(0|[1-9][0-9]{0,12})$' THEN true ELSE t.value::bigint > l.net_payable END) THEN
        RAISE EXCEPTION 'ERR_INVALID_INPUT: tax_amount' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.payout_batch_taxes (tenant_id, batch_id, staff_id, withheld, entered_by)
      SELECT b.tenant_id, b.id, t.key::uuid, t.value::bigint, a.staff_id FROM jsonb_each_text(v_taxes) t;
    ELSIF v_taxes <> '{}'::jsonb THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tax_off' USING ERRCODE = '55000';
    END IF;
  ELSIF b.state = 'paid' THEN -- 0322: a second click is answered only for the tax that was recorded
    IF (SELECT coalesce(jsonb_object_agg(t.key, t.value), '{}'::jsonb) FROM jsonb_each_text(v_taxes) t)
         <> (SELECT coalesce(jsonb_object_agg(x.staff_id::text, x.withheld::text), '{}'::jsonb) FROM public.payout_batch_taxes x WHERE x.tenant_id = b.tenant_id AND x.batch_id = b.id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_paid' USING ERRCODE = '55000';
    END IF;
  ELSIF v_taxes <> '{}'::jsonb THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_approved' USING ERRCODE = '55000';
  END IF;
  PERFORM public.commission_batch_mark_paid(p_batch, p_method);
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_versions_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'commission rule versions are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' THEN
      RAISE EXCEPTION 'a rule version is prepared as a draft' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.rule_id, NEW.version, NEW.kind, NEW.basis_points, NEW.fixed_amount, NEW.effective_from, NEW.prepared_by,
      NEW.prepared_as, NEW.prepared_at, NEW.command_key)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.rule_id, OLD.version, OLD.kind, OLD.basis_points, OLD.fixed_amount, OLD.effective_from,
      OLD.prepared_by, OLD.prepared_as, OLD.prepared_at, OLD.command_key)
     OR NOT (OLD.state = 'draft' AND NEW.state IN ('active','cancelled') OR OLD.state = 'active' AND NEW.state = 'superseded'
             -- 0322: an end that was set ahead can be brought forward, nothing else
             OR OLD.state = 'superseded' AND NEW.state = 'superseded' AND NEW.ended_at < OLD.ended_at AND NEW.ended_at >= OLD.effective_from
                AND (NEW.activated_by, NEW.activated_at) IS NOT DISTINCT FROM (OLD.activated_by, OLD.activated_at)) THEN
    RAISE EXCEPTION 'a rule version keeps its value; draft → active|cancelled, active → superseded' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.commission_rule_decide(p_version uuid, p_action text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_rule_actor(ARRAY['owner']);
  v public.commission_rule_versions;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO v FROM public.commission_rule_versions x WHERE x.tenant_id = a.tenant_id AND x.id = p_version FOR UPDATE;
  IF v.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: rule version not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_action = 'end' THEN -- 0318: an activated value stops now; one that has not started never starts. What was earned before keeps its value.
    IF v.state <> 'active' AND NOT (v.state = 'superseded' AND v.effective_from <= v_now AND v.ended_at > v_now) THEN -- 0322: also the value that still runs until a planned one
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_active' USING ERRCODE = '55000';
    END IF;
    -- 0322: and with it any older value of the rule that would come back into force
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v_now, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id AND (id = v.id OR v.effective_from <= v_now AND state = 'superseded' AND ended_at > greatest(v_now, effective_from));
    PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_end');
    RETURN;
  END IF;
  IF v.state <> 'draft' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_draft' USING ERRCODE = '55000';
  END IF;
  IF p_action = 'cancel' THEN
    UPDATE public.commission_rule_versions SET state = 'cancelled', ended_at = clock_timestamp() WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSIF p_action = 'activate' THEN
    IF NOT public.commission_kind_pays((SELECT r.contribution_type FROM public.commission_rules r WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id), v.kind) THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: kind_not_paid' USING ERRCODE = '22023';
    END IF;
    -- 0318: two rules for the same sale and the same priority would leave the choice to their version numbers, which nobody sees
    IF EXISTS (SELECT 1 FROM public.commission_rules r JOIN public.commission_rules o ON o.tenant_id = r.tenant_id AND o.id <> r.id
                 AND (o.contribution_type, o.role, o.staff_id, o.catalog_item_id, o.category, o.priority)
                     IS NOT DISTINCT FROM (r.contribution_type, r.role, r.staff_id, r.catalog_item_id, r.category, r.priority)
                 JOIN public.commission_rule_versions ov ON ov.tenant_id = o.tenant_id AND ov.rule_id = o.id
                  AND (ov.state = 'active' OR ov.state = 'superseded' AND ov.ended_at > greatest(v_now, v.effective_from, ov.effective_from)) -- 0322: or still runs
                WHERE r.tenant_id = v.tenant_id AND r.id = v.rule_id) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: same_scope' USING ERRCODE = '55000';
    END IF;
    UPDATE public.commission_rule_versions SET state = 'superseded', ended_at = greatest(v.effective_from, effective_from)
     WHERE tenant_id = v.tenant_id AND rule_id = v.rule_id
       AND (state = 'active' OR state = 'superseded' AND ended_at > greatest(v.effective_from, effective_from)); -- 0322: nothing older runs past the new start
    UPDATE public.commission_rule_versions SET state = 'active', activated_by = a.staff_id, activated_at = clock_timestamp()
     WHERE tenant_id = v.tenant_id AND id = v.id;
  ELSE
    RAISE EXCEPTION 'ERR_INVALID_INPUT: action' USING ERRCODE = '22023';
  END IF;
  PERFORM public.audit_append('settings_change', 'commission_rule', v.rule_id, 'success', 'commission_rule_' || p_action);
END
$function$;
