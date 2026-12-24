-- 0365_readers_without_the_clinic_lock: s-speed
-- A page that only reads waited for every writer of the clinic, and every writer for it: these readers judged their caller with tenant_actor_lock, which
-- holds staff_access:<tenant> to the end of the transaction. approval_actor asks the same membership, role and branch without the lock, as the dashboards
-- do since 0186. The bodies are the newest ones with that one call exchanged; none of them writes, and a reader called by a writer finds the
-- lock already held by it. Owner, grants, volatility, security and search_path stay. Expand-only.
-- Not here: a reader that writes an audit row or a read record (audit_append takes the lock itself), and the readers of the vendor's side.
CREATE OR REPLACE FUNCTION public.kasir_reader(p_branch uuid, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_branch uuid;
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, v_branch FROM public.approval_actor() a;
  IF role NOT IN ('owner','manager','fo_cashier','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the cashier' USING ERRCODE = '42501';
  END IF;
  IF role IN ('manager','fo_cashier') THEN
    IF v_branch IS NULL OR p_branch IS NOT NULL AND p_branch <> v_branch THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not your active branch' USING ERRCODE = '42501';
    END IF;
    branch_id := v_branch;
  ELSE
    branch_id := p_branch;
    IF branch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = kasir_reader.tenant_id AND b.id = kasir_reader.branch_id) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.lead_reader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.approval_actor() a;
  IF role NOT IN ('owner','central_cs','marketing','auditor','manager','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read leads' USING ERRCODE = '42501';
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.material_reader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.approval_actor() a;
  IF role NOT IN ('doctor','nurse','therapist','pharmacist','manager') OR branch_id IS NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read materials' USING ERRCODE = '42501';
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.template_reader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.approval_actor() a;
  IF role NOT IN ('owner','admin_pusat','facility_head','doctor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read document templates' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.tenant_capability('configuration') OR public.tenant_capability('clinical_read')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: templates are not available now' USING ERRCODE = '42501';
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_cost_reader(p_branch uuid, OUT tenant_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','finance','purchasing','auditor','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read stock value' USING ERRCODE = '42501';
  END IF;
  tenant_id := a.tenant_id;
  role := a.role;
  branch_id := public.stock_reader_branch(a.tenant_id, a.role, a.branch_id, p_branch);
  IF NOT public.stock_cost_readable(tenant_id, branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_reader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.approval_actor() a;
  IF role NOT IN ('owner','admin_pusat','finance','purchasing','auditor','manager','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read stock' USING ERRCODE = '42501';
  END IF;
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.campaign_workspace_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_open boolean;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF NOT public.campaign_workspace_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the campaign workspace' USING ERRCODE = '42501';
  END IF;
  v_open := public.campaign_gate_open(a.tenant_id);
  RETURN jsonb_build_object(
    'role', a.role,
    'can_manage', a.role IN ('owner','admin_pusat','marketing'),
    'gate', jsonb_build_object('open', v_open,
      'missing', CASE WHEN v_open OR a.role NOT IN ('owner','admin_pusat') THEN '[]'::jsonb
                      ELSE coalesce((SELECT jsonb_agg(m.label ORDER BY m.label) FROM public.feature_gate_missing('campaign_sending') m), '[]'::jsonb) END),
    'segments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'rules', s.rules,
                   'members', (SELECT count(*) FROM public.campaign_members(s.tenant_id, s.rules, v_today)), 'updated_at', s.updated_at)
                 ORDER BY s.name, s.id)
               FROM public.campaign_segments s WHERE s.tenant_id = a.tenant_id), '[]'::jsonb),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'channel', c.channel, 'active', c.active,
                   'segment_id', c.segment_id, 'template_id', c.template_id, 'template_name', t.name, 'scheduled_for', c.scheduled_for,
                   'send_state', c.send_state, 'queued_at', c.queued_at,
                   'outcomes', (SELECT jsonb_build_object(
                       'queued', count(*) FILTER (WHERE s.effective = 'queued'), 'sending', count(*) FILTER (WHERE s.effective = 'sending'),
                       'sent', count(*) FILTER (WHERE s.effective = 'sent'), 'skipped', count(*) FILTER (WHERE o.state = 'skipped'),
                       'failed', count(*) FILTER (WHERE s.effective = 'failed'),
                       'unknown', count(*) FILTER (WHERE s.effective = 'unknown'))
                     FROM public.outbound_messages o
                     LEFT JOIN public.messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
                     CROSS JOIN LATERAL (SELECT public.outbound_effective_state(o.state, o.claimed_at, m.status, v_now) AS effective) s
                    WHERE o.tenant_id = c.tenant_id AND o.source_kind = 'campaign' AND o.source_id = c.id))
                 ORDER BY c.active DESC, c.name, c.id)
               FROM public.campaigns c LEFT JOIN public.wa_templates t ON t.tenant_id = c.tenant_id AND t.id = c.template_id
              WHERE c.tenant_id = a.tenant_id), '[]'::jsonb),
    'templates', CASE WHEN a.role IN ('owner','admin_pusat','marketing') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name, t.id)
               FROM public.wa_templates t WHERE t.tenant_id = a.tenant_id AND t.category = 'marketing' AND t.status = 'approved'
                 AND public.outbound_template_ok(t.tenant_id, t.body)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'branches', coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id)
               FROM public.branches b WHERE b.tenant_id = a.tenant_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.campaigns_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF NOT public.campaigns_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read campaigns' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'can_manage', a.role IN ('owner','admin_pusat','marketing'),
    'campaigns', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'channel', c.channel, 'active', c.active,
        'leads', (SELECT count(*) FROM public.leads l WHERE l.tenant_id = c.tenant_id AND l.campaign_id = c.id)) ORDER BY c.active DESC, c.name)
      FROM public.campaigns c WHERE c.tenant_id = a.tenant_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.control_lines(p_patient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.approval_actor();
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
         'here', a.role = 'owner' OR b.id = a.branch_id, 'number', CASE WHEN a.role = 'owner' OR a.role <> 'doctor' AND b.id = a.branch_id THEN i.number END, 'allowed', t.allowed, 'until', t.until, 'moments', to_jsonb(t.moments), 'controls', x.rows,
         'left', greatest(t.allowed - x.taken, 0)) ORDER BY i.issued_at DESC, l.id)
      FROM public.invoices i JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
      JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
      JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
      CROSS JOIN LATERAL public.control_terms(l.tenant_id, l.id) t
      CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE c.state <> 'cancelled')::integer AS taken, coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'control_date', c.control_date, 'valid_until', c.valid_until, 'state', c.state,
             'moved', c.cancel_code IS NOT DISTINCT FROM 'moved') ORDER BY c.seq), '[]'::jsonb) AS rows FROM public.consultation_controls c WHERE c.tenant_id = l.tenant_id AND c.invoice_line_id = l.id) x
     WHERE i.tenant_id = a.tenant_id AND i.patient_id = ANY (public.patient_cluster(a.tenant_id, p.id)) AND i.state = 'issued' AND NOT i.consultation
       AND (i.issued_at > clock_timestamp() - interval '400 days' OR EXISTS (SELECT 1 FROM public.packages k WHERE k.tenant_id = l.tenant_id AND k.invoice_line_id = l.id AND k.validity_end > clock_timestamp() - interval '90 days'))
       AND t.allowed > 0 AND NOT public.consultation_line_refunded(l.tenant_id, l.id, NULL, NULL)), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.discount_manual_list(p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the discount report' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'line_id', l.id, 'invoice_id', i.id, 'invoice_number', i.number, 'invoice_state', i.state, 'issued_at', i.issued_at,
      'branch', jsonb_build_object('id', b.id, 'name', b.name), 'gross', l.unit_price * l.quantity, 'discount', l.discount,
      'requested', ap.amount_rupiah, 'reason', r.reason, 'reason_text', CASE WHEN r.id IS NOT NULL THEN public.discount_reason_text(l.tenant_id, r.reason, r.note, r.original_line_id, r.waives_fee) END,
      'state', CASE WHEN ap.id IS NULL THEN 'within_limit' ELSE ap.state END,
      'requester', jsonb_build_object('id', coalesce(ap.requested_by, i.issued_by), 'name', coalesce(rq.display_name, ib.display_name),
                                      'role', coalesce(ap.requested_as, i.issued_as), 'at', coalesce(ap.requested_at, i.issued_at)),
      'approver', CASE WHEN ap.decided_by IS NULL THEN NULL
                       ELSE jsonb_build_object('id', ap.decided_by, 'name', dc.display_name, 'role', ap.decided_as, 'at', ap.decided_at) END)
      ORDER BY i.issued_at DESC, l.id)
    FROM public.invoice_lines l
    JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state IN ('issued','void')
    JOIN public.branches b ON b.tenant_id = l.tenant_id AND b.id = l.branch_id
    LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
    LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
    LEFT JOIN public.staff rq ON rq.tenant_id = l.tenant_id AND rq.id = ap.requested_by
    LEFT JOIN public.staff dc ON dc.tenant_id = l.tenant_id AND dc.id = ap.decided_by
    LEFT JOIN public.staff ib ON ib.tenant_id = l.tenant_id AND ib.id = i.issued_by
   WHERE l.tenant_id = a.tenant_id AND l.discount_kind = 'manual' AND (p_branch IS NULL OR l.branch_id = p_branch)), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_get(p_followup uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  f public.followups;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','bc','finance','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read follow-ups' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO f FROM public.followups x WHERE x.tenant_id = a.tenant_id AND x.id = p_followup;
  IF f.id IS NULL OR NOT public.followups_readable(f.tenant_id, f.branch_id, f.rule_code, f.role_queue, f.assignee_staff_id)
     OR a.branch_id IS NOT NULL AND f.branch_id <> a.branch_id THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: follow-up not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role IN ('central_cs','manager','bc'), 'now', v_now,
    'followup', public.followup_json(f, a.role, public.followup_branch_today(f.tenant_id, f.branch_id, v_now)));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.followup_list(p_filter text, p_scope text, p_rule text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','bc','finance','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read follow-ups' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_filter, 'open') NOT IN ('all','open','due_today','overdue','done','dismissed') OR coalesce(p_scope, 'all') NOT IN ('all','mine','unassigned')
     OR p_rule IS NOT NULL AND p_rule NOT IN ('control_due','package_stage','package_expiry','instalment_locked','receivable','plan_unselected','no_show','dormant','reschedule_request','survey_low','recall') THEN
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.free_work_list(p_from date, p_to date, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read free work' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: period' USING ERRCODE = '22023';
  END IF;
  IF p_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = p_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('at', x.at, 'branch', b.name, 'reason', x.reason, 'reason_text', x.why, 'item', x.item, 'value', x.value, 'invoice_id', x.invoice_id, 'invoice_number', x.number,
                            'doctor_id', d.id, 'doctor', d.display_name, 'asked_by', q.display_name, 'approved_by', p.display_name) ORDER BY x.at DESC, x.id)
    FROM (
      SELECT l.id, l.tenant_id, l.branch_id, coalesce(ap.decided_at, i.issued_at) AS at, coalesce(r.reason, 'lain') AS reason,
             CASE WHEN r.id IS NOT NULL THEN public.discount_reason_text(l.tenant_id, r.reason, r.note, r.original_line_id, r.waives_fee) END AS why,
             cv.name AS item, l.discount AS value, i.id AS invoice_id, i.number, i.visit_id, coalesce(ap.requested_by, i.issued_by) AS asked, coalesce(ap.decided_by, i.issued_by) AS approved
        FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id AND i.state = 'issued'
        JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
        LEFT JOIN public.line_discount_reasons r ON r.tenant_id = l.tenant_id AND r.invoice_line_id = l.id
        LEFT JOIN public.approvals ap ON ap.tenant_id = l.tenant_id AND ap.id = l.discount_approval_id
       WHERE l.tenant_id = a.tenant_id AND l.discount_kind = 'manual' AND l.discount > 0 AND l.line_total = 0
      UNION ALL
      SELECT f.id, f.tenant_id, f.branch_id, e.started_at, 'perawatan', NULL, cv.name, f.value, NULL, NULL, f.visit_id, f.marked_by, NULL
        FROM public.visit_free_items f JOIN public.treatment_executions e ON e.tenant_id = f.tenant_id AND e.visit_id = f.visit_id AND e.plan_item_id = f.plan_item_id
        JOIN public.plan_items t ON t.tenant_id = f.tenant_id AND t.id = f.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE f.tenant_id = a.tenant_id AND f.withdrawn_at IS NULL) x
    JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id
    LEFT JOIN public.examinations ex ON ex.tenant_id = x.tenant_id AND ex.visit_id = x.visit_id
    LEFT JOIN public.staff d ON d.tenant_id = x.tenant_id AND d.id = ex.author_id
    LEFT JOIN public.staff q ON q.tenant_id = x.tenant_id AND q.id = x.asked
    LEFT JOIN public.staff p ON p.tenant_id = x.tenant_id AND p.id = x.approved
   WHERE (p_branch IS NULL OR x.branch_id = p_branch) AND (x.at AT TIME ZONE b.timezone)::date BETWEEN p_from AND p_to), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_list(p_filter text, p_branch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  IF coalesce(p_filter, 'all') !~ '^(all|unanswered|unassigned|mine|closed|label:[a-z][a-z0-9_]{1,30})$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  RETURN (
    WITH q AS MATERIALIZED (
      SELECT c.*, w.since, coalesce(greatest(c.last_inbound_at, c.last_outbound_at), c.created_at) AS active_at
        FROM public.conversations c
        CROSS JOIN LATERAL (SELECT max(coalesce(m.sent_at, m.provider_at, m.created_at)) AS at FROM public.messages m
                             WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.direction = 'out' AND m.status NOT IN ('queued','failed')
                               AND (m.author_staff_id IS NOT NULL OR m.sent_via = 'business_app')) r
        CROSS JOIN LATERAL (SELECT CASE WHEN c.state = 'open' AND c.last_inbound_at IS NOT NULL AND (r.at IS NULL OR r.at < c.last_inbound_at)
          -- a second message does not restart the wait; a chat reopened by hand without a new message waits as before it was closed
          THEN (SELECT coalesce(min(i.at) FILTER (WHERE c.closed_at IS NULL OR i.at > c.closed_at), min(i.at), c.last_inbound_at)
                  FROM (SELECT coalesce(m.provider_at, m.created_at) AS at FROM public.messages m
                         WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id AND m.direction = 'in') i
                 WHERE r.at IS NULL OR i.at > r.at) END AS since) w
       WHERE c.tenant_id = a.tenant_id AND public.inbox_readable(c.tenant_id, c.branch_id) AND (p_branch IS NULL OR c.branch_id = p_branch OR c.branch_id IS NULL))
    SELECT jsonb_build_object('role', a.role, 'can_write', a.role <> 'owner', 'now', v_now,
      'sla_minutes', coalesce((public.setting_value_at('SET-20', NULL, v_now) #>> '{}')::integer, 15),
      'unanswered', (SELECT count(*) FROM q WHERE q.since IS NOT NULL),
      'conversations', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', c.id, 'branch_id', c.branch_id, 'branch_name', b.name, 'contact_wa_id', c.contact_wa_id, 'contact_name_enc', c.contact_name_enc,
          'patient_id', c.patient_id, 'patient_name', (SELECT pt.full_name FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = c.patient_id),
          'assignee_staff_id', c.assignee_staff_id, 'assignee_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.assignee_staff_id),
          'state', c.state, 'labels', to_jsonb(c.labels), 'last_inbound_at', c.last_inbound_at, 'window_expires_at', c.window_expires_at,
          'window_open', c.window_expires_at IS NOT NULL AND v_now < c.window_expires_at, 'first_response_at', c.first_response_at,
          'awaiting_reply', c.since IS NOT NULL, 'waiting_since', c.since, 'last_activity_at', c.active_at)
          ORDER BY c.since NULLS LAST, c.active_at DESC, c.id)
        FROM q c LEFT JOIN public.branches b ON b.tenant_id = c.tenant_id AND b.id = c.branch_id
       WHERE CASE coalesce(p_filter, 'all')
               WHEN 'all' THEN c.state = 'open'
               WHEN 'unanswered' THEN c.since IS NOT NULL
               WHEN 'unassigned' THEN c.state = 'open' AND c.assignee_staff_id IS NULL
               WHEN 'mine' THEN c.state = 'open' AND c.assignee_staff_id = a.staff_id
               WHEN 'closed' THEN c.state = 'closed'
               ELSE c.state = 'open' AND substr(p_filter, 7) = ANY (c.labels) END), '[]'::jsonb)));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.inbox_thread_get(p_conversation uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  c public.conversations;
  v_now timestamptz;
  v_cluster uuid[];
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','fo_cashier','bc') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the inbox' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.conversations x WHERE x.tenant_id = a.tenant_id AND x.id = p_conversation;
  IF c.id IS NULL OR NOT public.inbox_readable(c.tenant_id, c.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: conversation not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := clock_timestamp();
  v_cluster := CASE WHEN c.patient_id IS NOT NULL THEN public.patient_cluster(c.tenant_id, public.patient_canonical(c.tenant_id, c.patient_id)) END;
  RETURN jsonb_build_object('role', a.role, 'can_write', a.role <> 'owner', 'now', v_now,
    'promo', CASE WHEN NOT public.campaign_gate_open(c.tenant_id) THEN 'locked' WHEN c.patient_id IS NOT NULL AND public.promo_number_recorded(c.tenant_id, c.patient_id, c.contact_wa_id)
                       AND public.promo_allowed(c.tenant_id, c.patient_id) THEN 'open' ELSE 'refused' END,
    'conversation', jsonb_build_object('id', c.id, 'branch_id', c.branch_id, 'contact_wa_id', c.contact_wa_id, 'contact_name_enc', c.contact_name_enc,
      'patient_id', c.patient_id, 'assignee_staff_id', c.assignee_staff_id, 'state', c.state, 'labels', to_jsonb(c.labels), 'stop_requested_at',
      CASE WHEN c.patient_id IS NOT NULL AND public.promo_allowed(c.tenant_id, c.patient_id) THEN NULL ELSE c.stop_requested_at END,
      'window_expires_at', c.window_expires_at, 'window_open', c.window_expires_at IS NOT NULL AND v_now < c.window_expires_at,
      'sending', public.inbox_can_send(c.tenant_id, c.waba_id, c.wa_number_id)),
    'messages', coalesce((SELECT jsonb_agg(jsonb_build_object('id', m.id, 'direction', m.direction, 'sent_via', m.sent_via, 'kind', m.kind,
        'body_enc', m.body_enc, 'template_name', (SELECT t.name FROM public.wa_templates t WHERE t.tenant_id = m.tenant_id AND t.id = m.template_id),
        'media_mime_type', m.media_mime_type, 'status', m.status, 'at', coalesce(m.provider_at, m.sent_at, m.created_at),
        'author_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = m.tenant_id AND s.id = m.author_staff_id))
        ORDER BY coalesce(m.provider_at, m.sent_at, m.created_at), m.id)
      FROM public.messages m WHERE m.tenant_id = c.tenant_id AND m.conversation_id = c.id), '[]'::jsonb),
    'patient', CASE WHEN c.patient_id IS NULL THEN NULL ELSE (SELECT jsonb_build_object('id', pt.id, 'full_name', pt.full_name, 'mrn', pt.mrn,
        'marketing_consent', EXISTS (SELECT 1 FROM public.consents k WHERE k.tenant_id = c.tenant_id AND k.purpose = 'marketing_wa'
                                       AND k.withdrawn_at IS NULL AND k.patient_id = ANY (v_cluster)),
        'next_appointment_at', (SELECT min(ap.starts_at) FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.patient_id = ANY (v_cluster)
                                  AND ap.starts_at >= v_now AND ap.state IN ('booked','confirmed')))
      FROM public.patients pt WHERE pt.tenant_id = c.tenant_id AND pt.id = public.patient_canonical(c.tenant_id, c.patient_id)) END,
    'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'language', t.language, 'category', t.category,
        'param_count', t.param_count, 'body', t.body) ORDER BY t.name, t.language)
      FROM public.wa_templates t WHERE t.tenant_id = c.tenant_id AND t.waba_id = c.waba_id AND t.status = 'approved' AND t.name <> 'ajakan_ulasan'), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.invoice_get(p_invoice uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  i public.invoices;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read invoices here' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO i FROM public.invoices x WHERE x.tenant_id = a.tenant_id AND x.id = p_invoice;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: invoice not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('id', i.id, 'branch_id', i.branch_id, 'state', i.state, 'issued_at', i.issued_at, 'is_pkp_at_issue', i.is_pkp_at_issue,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'catalog_version_id', l.catalog_version_id, 'quantity', l.quantity,
                                 'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total, 'tax_category', l.tax_category,
                                 'tax_basis', l.tax_basis, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount) ORDER BY l.created_at, l.id)
                         FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_contents_get(p_version uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','finance','auditor','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read package contents' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_versions v JOIN public.catalog_items i ON i.tenant_id = v.tenant_id AND i.id = v.item_id
                  WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND i.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package version not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('version_id', p_version, 'sold', EXISTS (SELECT 1 FROM public.catalog_versions v WHERE v.tenant_id = a.tenant_id AND v.id = p_version AND v.referenced_at IS NOT NULL),
    'can_edit', a.role IN ('owner','admin_pusat'),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('seq', c.seq, 'service_item_id', c.service_item_id, 'service', sv.name, 'count', c.count) ORDER BY c.seq)
                        FROM public.package_contents c
                        LEFT JOIN public.catalog_versions sv ON sv.tenant_id = c.tenant_id AND sv.item_id = c.service_item_id AND sv.state = 'active'
                       WHERE c.tenant_id = a.tenant_id AND c.package_version_id = p_version), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.package_sharing_get(p_item uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','manager','fo_cashier','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read package sharing' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.tenant_capability('configuration') OR public.tenant_capability('cashier')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: configuration is not available now' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.catalog_items i WHERE i.tenant_id = a.tenant_id AND i.id = p_item AND i.kind = 'package') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package template not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('item_id', p_item, 'enabled', public.package_sharing_at(a.tenant_id, p_item, clock_timestamp()),
    'can_change', a.role = 'owner',
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('version', s.version, 'enabled', s.enabled, 'changed_at', s.changed_at, 'changed_as', s.changed_as)
                                        ORDER BY s.version DESC)
                           FROM public.package_sharing s WHERE s.tenant_id = a.tenant_id AND s.item_id = p_item), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.promo_codes_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','marketing','finance','auditor','manager','fo_cashier') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read promo codes' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.tenant_capability('configuration') OR public.tenant_capability('cashier')) THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: promo codes are not available now' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'quota', c.quota, 'used', c.used, 'active', c.active,
      'versions', (SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'valid_from', v.valid_from, 'valid_to', v.valid_to,
                          'discount_kind', v.discount_kind, 'discount_value', v.discount_value, 'max_discount', v.max_discount,
                          'item_ids', v.item_ids, 'branch_ids', v.branch_ids, 'per_patient_limit', v.per_patient_limit,
                          'min_spend', v.min_spend, 'pay_method', v.pay_method, 'pay_bank', v.pay_bank, 'birthday_month', v.birthday_month,
                          'reserved', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'reserved'),
                          'consumed', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'),
                          'released', (SELECT count(*) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'released'),
                          'discount_given', (SELECT coalesce(sum(u.discount), 0) FROM public.promo_usages u WHERE u.tenant_id = v.tenant_id AND u.version_id = v.id AND u.state = 'consumed'))
                          ORDER BY v.version DESC)
                     FROM public.promo_code_versions v WHERE v.tenant_id = c.tenant_id AND v.promo_id = c.id))
      ORDER BY c.code) FROM public.promo_codes c WHERE c.tenant_id = a.tenant_id AND c.patient_id IS NULL), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_branch_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.approval_actor();
  v_now timestamptz := clock_timestamp();
  v_branch uuid;
BEGIN
  IF a.role NOT IN ('owner','admin_pusat','finance','purchasing','auditor','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read stock value' USING ERRCODE = '42501';
  END IF;
  IF a.role = 'manager' THEN
    SELECT c.branch_id INTO v_branch FROM public.stock_cost_reader(NULL) c;
  END IF;
  RETURN (
    WITH f AS (
      SELECT b.id AS branch_id, 0::numeric AS value, 0 AS unpriced_items, 0 AS low, 0 AS near_batches, 0::numeric AS near_value, 0 AS near_unpriced,
             0 AS expired_batches, 0::numeric AS expired_value, 0 AS expired_unpriced, 0 AS vials
        FROM public.branches b WHERE b.tenant_id = a.tenant_id
      UNION ALL
      SELECT c.branch_id, c.value, (c.uncosted_quantity > 0)::integer, 0, 0, 0, 0, 0, 0, 0, 0 FROM public.stock_costs c WHERE c.tenant_id = a.tenant_id
      UNION ALL
      SELECT x.branch_id, 0, 0, (x.kind = 'low')::integer, 0, 0, 0, 0, 0, 0, (x.kind = 'vial_lapsed')::integer
        FROM public.stock_alert_facts(a.tenant_id, v_now) x WHERE x.kind IN ('low','vial_lapsed')
      UNION ALL
      SELECT y.branch_id, 0, 0, 0, (NOT y.expired)::integer, CASE WHEN y.expired THEN 0 ELSE coalesce(y.val, 0) END, (NOT y.expired AND y.val IS NULL)::integer,
             y.expired::integer, CASE WHEN y.expired THEN coalesce(y.val, 0) ELSE 0 END, (y.expired AND y.val IS NULL)::integer, 0
        FROM (SELECT b.branch_id, b.expiry <= d.today AS expired,
                     (SELECT round(b.quantity * c.last_unit_cost) FROM public.stock_costs c
                       WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.branch_id AND c.item_id = b.item_id) AS val
                FROM (SELECT br.id, public.stock_expiry_days(a.tenant_id, br.id, v_now) AS days, public.stock_local_date(a.tenant_id, br.id, v_now) AS today
                        FROM public.branches br WHERE br.tenant_id = a.tenant_id) d
                JOIN public.stock_batches b ON b.tenant_id = a.tenant_id AND b.branch_id = d.id
               WHERE b.quantity > 0 AND (b.expiry <= d.today OR b.state = 'active' AND b.expiry <= d.today + d.days)) y),
    g AS (
      SELECT f.branch_id, jsonb_build_object('value', coalesce(sum(f.value), 0)::bigint, 'unpriced_items', coalesce(sum(f.unpriced_items), 0), 'low', coalesce(sum(f.low), 0),
               'near_batches', coalesce(sum(f.near_batches), 0), 'near_value', coalesce(sum(f.near_value), 0)::bigint, 'near_unpriced', coalesce(sum(f.near_unpriced), 0),
               'expired_batches', coalesce(sum(f.expired_batches), 0), 'expired_value', coalesce(sum(f.expired_value), 0)::bigint, 'expired_unpriced', coalesce(sum(f.expired_unpriced), 0),
               'vials', coalesce(sum(f.vials), 0)) AS j
        FROM f WHERE v_branch IS NULL OR f.branch_id = v_branch
       GROUP BY GROUPING SETS ((f.branch_id), ()))
    SELECT jsonb_build_object('role', a.role, 'as_of', v_now, 'total', (SELECT g.j FROM g WHERE g.branch_id IS NULL),
             'branches', coalesce((SELECT jsonb_agg(g.j || jsonb_build_object('id', b.id, 'name', b.name, 'near_expiry_days', public.stock_expiry_days(a.tenant_id, b.id, v_now))
                                           ORDER BY b.name, b.id)
                            FROM g JOIN public.branches b ON b.tenant_id = a.tenant_id AND b.id = g.branch_id), '[]'::jsonb)));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_item_profile_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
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
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.stock_sample_list(p_branch uuid, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.approval_actor();
  b public.branches;
  v_from date;
  v_now date;
BEGIN
  IF a.role NOT IN ('owner','auditor','manager','pharmacist') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read samples' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = a.tenant_id AND x.id = CASE WHEN a.role IN ('manager','pharmacist') THEN coalesce(p_branch, a.branch_id) ELSE p_branch END;
  IF b.id IS NULL OR NOT public.stock_readable(a.tenant_id, b.id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  v_now := public.stock_local_date(b.tenant_id, b.id, clock_timestamp());
  v_from := date_trunc('month', coalesce(p_month, v_now))::date;
  RETURN jsonb_build_object('branch', jsonb_build_object('id', b.id, 'name', b.name), 'role', a.role, 'month', v_from, 'today', v_now,
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'at', s.recorded_at, 'item', public.pharmacy_item_name(s.tenant_id, s.item_id), 'batch_no', sb.batch_no,
                                'quantity', s.quantity, 'note', s.note,
                                'used_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = s.tenant_id AND x.id = s.used_by),
                                'recorded_by', (SELECT x.display_name FROM public.staff x WHERE x.tenant_id = s.tenant_id AND x.id = s.recorded_by)) ORDER BY s.recorded_at DESC, s.id DESC)
                        FROM public.stock_samples s JOIN public.stock_batches sb ON sb.tenant_id = s.tenant_id AND sb.id = s.batch_id
                       WHERE s.tenant_id = b.tenant_id AND s.branch_id = b.id
                         AND s.recorded_at >= v_from::timestamp AT TIME ZONE b.timezone AND s.recorded_at < (v_from + interval '1 month') AT TIME ZONE b.timezone), '[]'::jsonb),
    'options', CASE WHEN a.role = 'pharmacist' THEN jsonb_build_object(
      'batches', coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id', sb.id, 'depot_id', h.depot_id, 'depot', dp.name, 'item', public.pharmacy_item_name(sb.tenant_id, sb.item_id), 'batch_no', sb.batch_no,
                                              'expiry', sb.expiry, 'held', h.quantity) ORDER BY sb.item_id, sb.expiry, sb.id, h.depot_id)
                             FROM public.batch_holdings h JOIN public.stock_batches sb ON sb.tenant_id = h.tenant_id AND sb.id = h.batch_id
                             JOIN public.stock_items si ON si.tenant_id = sb.tenant_id AND si.id = sb.item_id AND si.active
                             JOIN public.depots dp ON dp.tenant_id = h.tenant_id AND dp.id = h.depot_id
                            WHERE h.tenant_id = b.tenant_id AND h.branch_id = b.id AND h.quantity > 0 AND public.stock_unfit_reason(sb) IS NULL AND NOT public.stock_item_no_sample(si)), '[]'::jsonb),
      'staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) ORDER BY x.name, x.id) FROM public.stock_sample_staff(b.tenant_id, b.id) x), '[]'::jsonb)) END);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.survey_list(p_branch uuid DEFAULT NULL::uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read surveys' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND (p_to < p_from OR p_to - p_from > 366) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'rows', coalesce((
    SELECT jsonb_agg(r ORDER BY r ->> 'recorded_at' DESC, r ->> 'id' DESC) FROM (
      SELECT jsonb_build_object('id', s.id, 'branch_id', s.branch_id,
               'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = s.tenant_id AND b.id = s.branch_id),
               'day', public.followup_branch_today(s.tenant_id, s.branch_id, s.recorded_at), 'score', s.score,
               'review_eligible', s.review_eligible,
               'followup_state', (SELECT f.state FROM public.followups f WHERE f.tenant_id = s.tenant_id AND f.id = s.followup_id),
               'consent_masked', NOT v.identity AND a.role = 'marketing',
               'patient_name', CASE WHEN v.identity THEN pt.full_name END,
               'patient_mrn', CASE WHEN v.identity THEN pt.mrn WHEN a.role = 'auditor' THEN '***' || right(pt.mrn, 3) END,
               'recorded_at', s.recorded_at) AS r
        FROM public.surveys s
        JOIN public.patients pt ON pt.tenant_id = s.tenant_id AND pt.id = s.patient_id
        CROSS JOIN LATERAL (SELECT a.role IN ('owner','central_cs','manager')
                                   OR a.role = 'marketing' AND public.promo_allowed(s.tenant_id, s.patient_id) AS identity) v
       WHERE s.tenant_id = a.tenant_id AND public.surveys_readable(s.tenant_id, s.branch_id)
         AND (a.branch_id IS NULL OR s.branch_id = a.branch_id)
         AND (p_branch IS NULL OR s.branch_id = p_branch)
         AND (p_from IS NULL OR public.followup_branch_today(s.tenant_id, s.branch_id, s.recorded_at) >= p_from)
         AND (p_to IS NULL OR public.followup_branch_today(s.tenant_id, s.branch_id, s.recorded_at) <= p_to)
       ORDER BY s.recorded_at DESC, s.id DESC LIMIT 200) q), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.survey_summary(p_branch uuid DEFAULT NULL::uuid, p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','central_cs','manager','marketing','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read surveys' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND (p_to < p_from OR p_to - p_from > 366) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: range' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('branch_id', g.branch_id, 'total', g.total, 'low_count', g.low,
             'avg_score', round(g.sum_score::numeric / g.total, 2), 'low_pct', round(g.low * 100.0 / g.total, 2)) ORDER BY g.branch_id)
      FROM (SELECT s.branch_id, count(*)::integer AS total, count(*) FILTER (WHERE s.score <= 2)::integer AS low, sum(s.score)::integer AS sum_score
              -- 0187: the right is judged once per branch, and the local days are an instant range of the branch
              FROM (SELECT x.id, x.timezone FROM public.branches x WHERE x.tenant_id = a.tenant_id AND public.surveys_readable(x.tenant_id, x.id) OFFSET 0) b
              JOIN public.surveys s ON s.branch_id = b.id
             WHERE s.tenant_id = a.tenant_id
               AND (a.branch_id IS NULL OR s.branch_id = a.branch_id)
               AND (p_branch IS NULL OR s.branch_id = p_branch)
               AND (p_from IS NULL OR s.recorded_at >= p_from::timestamp AT TIME ZONE b.timezone)
               AND (p_to IS NULL OR s.recorded_at < (p_to + 1)::timestamp AT TIME ZONE b.timezone)
             GROUP BY s.branch_id) g), '[]'::jsonb);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.target_list(p_period text DEFAULT NULL::text, p_branch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  w record;
  v_branch uuid := p_branch;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.approval_actor() x;
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not list staff targets' USING ERRCODE = '42501';
  END IF;
  IF a.role = 'manager' THEN
    v_branch := coalesce(p_branch, a.branch_id);
    IF v_branch IS NULL OR NOT public.app_branch_allowed(v_branch) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: not your branch' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF v_branch IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  w := public.target_period(p_period);
  RETURN jsonb_build_object('role', a.role, 'period', w.period_key, 'period_kind', w.period_kind, 'branch_id', v_branch, 'can_set', a.role = 'owner',
    'rows', coalesce((SELECT jsonb_agg(public.target_row(a.tenant_id, st.id, w.period_key, w.period_start, w.period_end, v_branch) ORDER BY st.display_name, st.id)
                        FROM public.staff st
                       WHERE st.tenant_id = a.tenant_id
                         AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = st.tenant_id AND r.staff_id = st.id AND r.role = ANY (public.target_own_roles()))
                         AND (v_branch IS NULL OR EXISTS (SELECT 1 FROM public.staff_branches sb WHERE sb.tenant_id = st.tenant_id AND sb.staff_id = st.id AND sb.branch_id = v_branch))), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.target_mine(p_period text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  w record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF NOT a.role = ANY (public.target_own_roles()) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role has no own target' USING ERRCODE = '42501';
  END IF;
  w := public.target_period(p_period);
  RETURN jsonb_build_object('period', w.period_key, 'period_kind', w.period_kind, 'period_start', w.period_start, 'period_end', w.period_end)
         || public.target_row(a.tenant_id, a.staff_id, w.period_key, w.period_start, w.period_end);
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.tax_profile_get()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  t public.tenants;
  v_today date;
  v_turnover bigint;
  v_year bigint;
  y public.tax_turnover_openings;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','finance','admin_pusat','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the tax profile' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO t FROM public.tenants x WHERE x.id = a.tenant_id;
  v_today := public.tax_local_date(a.tenant_id, clock_timestamp(), NULL);
  v_year := public.tax_turnover_year(a.tenant_id, v_today);
  SELECT * INTO y FROM public.tax_turnover_openings x WHERE x.tenant_id = a.tenant_id AND x.book_year = extract(year FROM v_today) ORDER BY x.seq DESC LIMIT 1;
  -- 0270 (rulebook 95): the figure finance added lies in this book year, so inside the last 12 months; without it the early warning stayed silent
  v_turnover := public.tax_turnover_12m(a.tenant_id, v_today) + coalesce(y.amount, 0);
  RETURN jsonb_build_object(
    'npwp', t.npwp, 'tax_address', t.tax_address, 'is_pkp', t.is_pkp, 'pkp_effective_from', t.pkp_effective_from,
    'pkp_now', public.tax_pkp_at(a.tenant_id, clock_timestamp(), NULL),
    'vat_gate_open', public.feature_gate_open('vat_on_invoices'),
    'can_change', a.role = 'owner',
    'turnover_12m', v_turnover, 'as_of', v_today,
    'warning', CASE WHEN t.is_pkp THEN 'none' WHEN v_turnover >= 4800000000 THEN 'over' WHEN v_turnover >= 4000000000 THEN 'near' ELSE 'none' END,
    -- 0261 (rulebook 95): the duty follows the book year; the 12-month figure warns earlier. Sales outside this software are only what finance added.
    'book_year', extract(year FROM v_today)::integer, 'turnover_year', v_year + coalesce(y.amount, 0),
    'turnover_opening', CASE WHEN y.id IS NOT NULL THEN jsonb_build_object('amount', y.amount, 'source', y.source_note, 'at', y.recorded_at,
                          'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = y.tenant_id AND s.id = y.recorded_by)) END,
    -- 0352 (T5): last year, for the card about the income tax of the PT
    'turnover_last_year', public.tax_turnover_year(a.tenant_id, make_date(extract(year FROM v_today)::integer - 1, 12, 31))
                          + coalesce((SELECT x.amount FROM public.tax_turnover_openings x WHERE x.tenant_id = a.tenant_id AND x.book_year = extract(year FROM v_today) - 1 ORDER BY x.seq DESC LIMIT 1), 0),
    'data_since', (SELECT min(public.tax_local_date(i.tenant_id, i.issued_at, i.branch_id)) FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.issued_at IS NOT NULL),
    'year_over', NOT t.is_pkp AND v_year + coalesce(y.amount, 0) > 4800000000, 'can_add_turnover', a.role = 'finance',
    'history', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'npwp', c.npwp, 'is_pkp', c.is_pkp, 'pkp_effective_from', c.pkp_effective_from,
                                   'reason', c.reason, 'changed_at', c.changed_at, 'changed_by', s.display_name) ORDER BY c.changed_at DESC, c.id DESC)
                           FROM (SELECT * FROM public.tax_profile_changes x WHERE x.tenant_id = a.tenant_id ORDER BY x.changed_at DESC, x.id DESC LIMIT 50) c
                           JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.changed_by), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.wa_templates_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.approval_actor() x;
  IF NOT public.wa_templates_readable(a.tenant_id) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read templates' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'can_manage', a.role IN ('owner','admin_pusat','marketing'),
    'templates', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'language', t.language, 'category', t.category,
        'status', t.status, 'body', t.body, 'param_count', t.param_count, 'updated_at', t.updated_at) ORDER BY t.name, t.language)
      FROM public.wa_templates t JOIN public.waba_accounts w ON w.tenant_id = t.tenant_id AND w.id = t.waba_id AND w.state <> 'revoked'
     WHERE t.tenant_id = a.tenant_id), '[]'::jsonb));
END
$function$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.automation_log_list(p_scenario text DEFAULT NULL::text, p_state text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record;
  v_now timestamptz := clock_timestamp();
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','admin_pusat','central_cs','marketing','auditor','manager','facility_head') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read the delivery log' USING ERRCODE = '42501';
  END IF;
  IF p_scenario IS NOT NULL AND p_scenario NOT IN ('pengingat','aftercare','kepuasan','rencana','belum_jadwal','isi_ulang','ulang_tahun','ulasan')
     OR coalesce(p_state, 'all') NOT IN ('all','queued','sent','capped','skipped','failed','unknown') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: filter' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('role', a.role, 'rows', coalesce((
    SELECT jsonb_agg(r ORDER BY r ->> 'created_at' DESC, r ->> 'id' DESC) FROM (
      SELECT jsonb_build_object('id', x.id, 'scenario', x.scenario, 'branch_id', x.branch_id,
               'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = x.tenant_id AND b.id = x.branch_id),
               'original_planned_for', x.original_planned_for, 'planned_for', x.planned_for, 'cap_deferred_days', x.cap_deferred_days,
               'capped', x.cap_deferred_days > 0 OR coalesce(x.skip_reason, o.skip_reason, '') = 'cap_horizon_exceeded',
               'state', CASE WHEN x.state = 'skipped' THEN 'skipped' ELSE coalesce(s.effective, 'queued') END, 'skip_reason', coalesce(x.skip_reason, o.skip_reason),
               'consent_masked', NOT v.identity AND a.role = 'marketing',
               'patient_name', CASE WHEN v.identity THEN pt.full_name END,
               'patient_mrn', CASE WHEN v.identity THEN pt.mrn WHEN a.role = 'auditor' THEN '***' || right(pt.mrn, 3) END,
               'created_at', x.created_at) AS r
        FROM public.automation_occurrences x
        JOIN public.patients pt ON pt.tenant_id = x.tenant_id AND pt.id = x.patient_id
        LEFT JOIN public.outbound_messages o ON o.tenant_id = x.tenant_id AND o.id = x.outbound_id
        LEFT JOIN public.messages m ON m.tenant_id = o.tenant_id AND m.id = o.message_id
        CROSS JOIN LATERAL (SELECT public.outbound_effective_state(o.state, o.claimed_at, m.status, v_now) AS effective) s
        CROSS JOIN LATERAL (SELECT a.role IN ('owner','admin_pusat','central_cs','facility_head','manager')
                                   OR a.role = 'marketing' AND public.promo_allowed(x.tenant_id, x.patient_id) AS identity) v
       WHERE x.tenant_id = a.tenant_id AND public.automation_occurrences_readable(x.tenant_id, x.branch_id)
         AND (a.branch_id IS NULL OR x.branch_id = a.branch_id)
         AND (p_scenario IS NULL OR x.scenario = p_scenario)
         AND CASE coalesce(p_state, 'all') WHEN 'all' THEN true
               WHEN 'capped' THEN x.cap_deferred_days > 0 OR coalesce(x.skip_reason, o.skip_reason, '') = 'cap_horizon_exceeded'
               WHEN 'skipped' THEN x.state = 'skipped' OR s.effective = 'skipped'
               WHEN 'queued' THEN x.state = 'queued' AND coalesce(s.effective, 'queued') IN ('queued','sending')
               ELSE x.state = 'queued' AND s.effective = p_state END
       ORDER BY x.created_at DESC, x.id DESC LIMIT 200) q), '[]'::jsonb));
END
$function$;--> statement-breakpoint
-- cash_office writes with kasir_actor, which takes the lock, and reads with kasir_reader, which no longer does: two questions, so that the lock order of
-- its writers can be read from the text (tests/db/lock-order.ts). Same answers.
CREATE OR REPLACE FUNCTION public.cash_office(p_branch uuid, p_write boolean, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF p_write THEN
    SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.kasir_actor() a;
  END IF;
  IF p_write IS NOT TRUE THEN
    SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.kasir_reader(NULL) a;
  END IF;
  IF role = 'fo_cashier' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not use petty cash' USING ERRCODE = '42501';
  END IF;
  IF p_branch IS NOT NULL AND branch_id IS DISTINCT FROM p_branch AND (branch_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = cash_office.tenant_id AND b.id = p_branch))
     OR p_write AND coalesce(branch_id, p_branch) IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  branch_id := coalesce(branch_id, p_branch);
END
$function$;
