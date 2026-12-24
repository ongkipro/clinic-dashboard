-- 0293_commission_review: r-commission
-- Repairs after the outside review of the commission work. Functions only: no table, no stored row changes. Each body is the newest one plus the lines marked 0293.

-- commission_session_cheaper: each cheaper swap is a fact of its own. With the session as the fact, the second swap of one session met the unique key of the adjustments
-- (entitlement, fact) and was dropped, so the sales commission stayed too high.
CREATE OR REPLACE FUNCTION public.commission_session_cheaper()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  pk public.packages;
  v_drop bigint;
BEGIN
  IF NEW.allocated_value < OLD.allocated_value THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
    SELECT * INTO pk FROM public.packages x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.package_id;
    -- the cumulative drop of the sessions' bases against the package line's base (independent of who earns and how much is paid)
    v_drop := greatest((SELECT l.vat_base FROM public.invoice_lines l WHERE l.tenant_id = pk.tenant_id AND l.id = pk.invoice_line_id)
                       - (SELECT coalesce(sum(s.vat_base), 0) FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state <> 'reversed'), 0)::bigint;
    PERFORM public.commission_line_moved(pk.tenant_id, pk.invoice_line_id, v_drop, 'substitution', 'package_session', public.uuid_generate_v7()); -- 0293: a session can be swapped twice
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint

-- commission_session_sync: a session swapped for a dearer service has two lines, each with its own sales commission. The share of the package was taken over the whole value and
-- the commission on the difference was left out; now what the performer is left with is the value less both.
CREATE OR REPLACE FUNCTION public.commission_session_sync(p_tenant uuid, p_session uuid, p_cause text, p_fact_kind text, p_fact uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  s public.package_sessions;
  e public.treatment_executions;
  pk public.packages;
  m record;
  c record;
  v_at timestamptz;
  v_new boolean;
  v_staff uuid;
  v_value bigint;
  v_sales bigint;
BEGIN
  SELECT * INTO s FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.id = p_session;
  IF s.id IS NULL OR s.state <> 'redeemed' OR s.reserved_execution_id IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = s.reserved_execution_id;
  SELECT o.* INTO pk FROM public.packages x JOIN public.packages o ON o.tenant_id = x.tenant_id AND o.id = coalesce(x.restored_from_id, x.id)
   WHERE x.tenant_id = p_tenant AND x.id = s.package_id;
  IF pk.invoice_line_id IS NULL THEN
    v_at := s.redeemed_at;
    IF NOT pk.is_opening OR v_at < public.commission_earned_from() THEN
      RETURN;
    END IF;
  ELSE
    SELECT i.issued_at INTO v_at FROM public.invoices i WHERE i.tenant_id = pk.tenant_id AND i.id = pk.invoice_id;
  END IF;
  v_new := v_at >= public.commission_earned_from();
  v_staff := public.commission_performer_of(p_tenant, e.id);
  v_value := s.vat_base + coalesce((SELECT sum(x.kept_net) FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                                      JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
                                      CROSS JOIN LATERAL public.commission_line_money(l.tenant_id, l.id) x WHERE u.tenant_id = p_tenant AND u.session_id = s.id), 0)::bigint;
  SELECT * INTO m FROM public.commission_line_money(p_tenant, pk.invoice_line_id);
  -- 0293: the session's share of the sales commission of its package, and what was paid on its difference line
  v_sales := CASE WHEN m.kept_net > 0 THEN round(s.vat_base::numeric * public.commission_line_sales(p_tenant, pk.invoice_line_id) / m.kept_net) ELSE 0 END
    + coalesce((SELECT sum(public.commission_line_sales(l.tenant_id, l.id)) FROM public.package_substitutions u JOIN public.invoice_lines l ON l.tenant_id = u.tenant_id AND l.substitution_id = u.id
                 WHERE u.tenant_id = p_tenant AND u.session_id = s.id), 0);
  PERFORM public.commission_contribution(p_tenant, coalesce(s.redeemed_branch_id, e.branch_id), v_staff, 'performer', 'treatment_execution', e.id, pk.invoice_line_id, v_at);
  FOR c IN SELECT cc.id, cc.staff_id, cc.rule_version_id, v.kind, v.fixed_amount FROM public.commission_contributions cc
             JOIN public.commission_rule_versions v ON v.tenant_id = cc.tenant_id AND v.id = cc.rule_version_id
            WHERE cc.tenant_id = p_tenant AND cc.source_kind = 'treatment_execution' AND cc.source_id = e.id ORDER BY (cc.staff_id = v_staff), cc.id LOOP
    PERFORM public.commission_settle(p_tenant, c.id,
      CASE WHEN c.staff_id <> v_staff THEN 0
           WHEN v_new THEN public.commission_performer_amount(p_tenant, c.rule_version_id, v_value, v_sales, v_value)
           WHEN c.kind = 'fixed' THEN c.fixed_amount ELSE 0 END,
      CASE WHEN c.kind = 'percent' THEN v_value ELSE 0 END, p_cause, p_fact_kind, p_fact, 'session', s.id);
  END LOOP;
END
$function$;--> statement-breakpoint

-- commission_patient_merged: a bill first paid while two patients were one had no new-patient row, so the undo gave nothing back.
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
  IF TG_OP = 'UPDATE' THEN -- 0293: apart again, each bill of either patient is judged on its own patient
    FOR r IN SELECT l.id, i.id AS invoice, i.sold_branch_id, i.issued_at, public.commission_new_patient_staff(i.tenant_id, i.id) AS staff
               FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
              WHERE i.tenant_id = NEW.tenant_id AND i.patient_id IN (NEW.survivor_id, NEW.merged_id) AND i.state = 'issued' AND i.visit_id IS NOT NULL
                AND i.issued_at >= public.commission_earned_from() ORDER BY l.id LOOP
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
$function$;--> statement-breakpoint

-- commission_batch_open: a month before one already submitted is refused. A submitted batch holds everything earned until its end, so the earlier month would be empty and only repeat debts
-- that a rejection of the later batch takes away again.
CREATE OR REPLACE FUNCTION public.commission_batch_open(p_key text, p_period text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.commission_batch_actor(ARRAY['finance']);
  w record;
  v_id uuid;
BEGIN
  SELECT b.id INTO v_id FROM public.payout_batches b WHERE b.tenant_id = a.tenant_id AND (b.command_key = p_key OR b.period_key = p_period);
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF coalesce(p_period, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' OR coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,128}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  w := public.commission_period(a.tenant_id, p_period);
  IF w.period_end > clock_timestamp() + interval '40 days' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period_in_future' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.payout_batches x WHERE x.tenant_id = a.tenant_id AND x.period_start > w.period_start AND x.state <> 'draft') THEN -- 0293
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: later_batch_exists' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.payout_batches (tenant_id, period_key, period_start, period_end, closing_day, created_by, command_key)
  VALUES (a.tenant_id, p_period, w.period_start, w.period_end, w.closing_day, a.staff_id, p_key) RETURNING id INTO v_id;
  RETURN v_id;
END
$function$;--> statement-breakpoint

-- commission_batch_sync: a rejection can take away the last unpaid line of a person who left; the case of that person was only opened or closed at the next paid batch.
CREATE OR REPLACE FUNCTION public.commission_batch_sync()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF NEW.type <> 'commission_batch' OR NEW.subject_kind <> 'payout_batch' OR OLD.state <> 'pending' OR NEW.state = 'pending' THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || NEW.tenant_id::text, 0));
  IF NEW.state = 'approved' THEN
    UPDATE public.payout_batches SET state = 'approved' WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id AND state = 'pending_approval';
    IF FOUND THEN
      INSERT INTO public.domain_events (tenant_id, type, aggregate_kind, aggregate_id, payload)
      VALUES (NEW.tenant_id, 'PayoutBatchApproved', 'payout_batch', NEW.subject_id, jsonb_build_object('batch_id', NEW.subject_id, 'approval_id', NEW.id));
    END IF;
  ELSE
    -- rejected or cancelled (r2 P2-3): back to draft, and only then its items and lines go, so a resubmit materializes afresh
    UPDATE public.payout_batches SET state = 'draft', submitted_at = NULL, submitted_by = NULL
     WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id AND state = 'pending_approval';
    IF FOUND THEN
      DELETE FROM public.payout_batch_items WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.subject_id;
      DELETE FROM public.payout_batch_branches WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.subject_id;
      DELETE FROM public.payout_batch_lines WHERE tenant_id = NEW.tenant_id AND batch_id = NEW.subject_id;
      PERFORM public.commission_exit_receivables(NEW.tenant_id); -- 0293
    END IF;
  END IF;
  RETURN NULL;
END
$function$;--> statement-breakpoint

-- commission_payout_moves: batches from before 0269: a late correction of an earlier batch was booked when that batch was paid; the next batch took it off what it pays out a second time.
CREATE OR REPLACE FUNCTION public.commission_payout_moves(p_tenant uuid, p_batch uuid DEFAULT NULL::uuid)
 RETURNS TABLE(batch_id uuid, paid_at timestamp with time zone, paid_method text, staff_id uuid, branch_id uuid, part text, payable bigint, debt bigint, money bigint, between_branches bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH b AS (SELECT x.id, x.paid_at, x.paid_method FROM public.payout_batches x WHERE x.tenant_id = p_tenant AND x.state = 'paid' AND (p_batch IS NULL OR x.id = p_batch)),
  tx AS (SELECT * FROM public.commission_payout_taxes(p_tenant, p_batch))
  SELECT b.id, b.paid_at, b.paid_method, z.staff_id, z.branch_id, 'paid', z.earned - z.lowered + z.lowered_debt, z.recovered + z.lowered_debt, z.paid - coalesce(tx.tax, 0), z.earned - z.lowered - z.recovered - z.paid
    FROM b JOIN public.payout_batch_branches z ON z.tenant_id = p_tenant AND z.batch_id = b.id
    LEFT JOIN tx ON tx.batch_id = z.batch_id AND tx.staff_id = z.staff_id AND tx.branch_id = z.branch_id
  UNION ALL
  SELECT b.id, b.paid_at, b.paid_method, l.staff_id, NULL, 'paid', l.gross + k.v, l.gross + k.v - l.net_payable, l.net_payable - coalesce(tx.tax, 0), 0
    FROM b JOIN public.payout_batch_lines l ON l.tenant_id = p_tenant AND l.batch_id = b.id AND l.recovered IS NULL
    LEFT JOIN tx ON tx.batch_id = l.batch_id AND tx.staff_id = l.staff_id AND tx.branch_id IS NULL
   CROSS JOIN LATERAL (SELECT coalesce(sum(x.amount), 0)::bigint AS v FROM public.payout_batch_items i JOIN public.commission_adjustments x ON x.tenant_id = i.tenant_id AND x.id = i.adjustment_id AND NOT x.after_payout
                        WHERE i.tenant_id = p_tenant AND i.batch_id = b.id AND i.staff_id = l.staff_id
                          AND EXISTS (SELECT 1 FROM public.payout_batch_items y WHERE y.tenant_id = p_tenant AND y.batch_id = b.id AND y.entitlement_id = x.entitlement_id)) k -- 0293: of this batch's own earnings
  UNION ALL
  SELECT b.id, b.paid_at, b.paid_method, x.staff_id, x.branch_id, 'late', x.amount, x.amount, 0, 0
    FROM b JOIN public.payout_batch_items i ON i.tenant_id = p_tenant AND i.batch_id = b.id AND i.entitlement_id IS NOT NULL
    JOIN public.commission_adjustments x ON x.tenant_id = p_tenant AND x.entitlement_id = i.entitlement_id AND NOT x.after_payout
   WHERE NOT EXISTS (SELECT 1 FROM public.payout_batch_items y WHERE y.tenant_id = p_tenant AND y.batch_id = b.id AND y.adjustment_id = x.id)
$function$;
