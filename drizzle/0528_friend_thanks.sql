-- 0528_friend_thanks: wgrowt (VF-5, d-patient 12, PR-30, PR-34). Expand only. Gives a price cut and takes one back by itself: REVIEW_REQUIRED.
-- Thank-you for bringing a friend, on Diajak oleh and Voucher pasien (0342, 0410). Once the friend's first paid visit is over, and the friend said yes to being
-- named, a task in Tindak Lanjut proposes the voucher with the clinic's standard value (SET-52). The owner or the manager gives it in one press; the limits of
-- SET-12 hold as for every voucher. One task and one voucher per friend, also after a merge. When all money of the friend's visits went back, an unused voucher
-- is taken back at once and who gave it is told; a used one stays. No points, no chain, no message by itself.
-- Changed: voucher_give and patient_vouchers no longer count a friend whose money went back; followup_json and followup_list know the new reason.
-- Constraint made wider: followups, one more reason.
-- Rollback: the older image never calls referral_thank; a task of the new reason shows as a plain follow-up.
INSERT INTO public.setting_defs (key, group_slug, label, kind, scope, spec, default_value, changers, drafts)
SELECT 'SET-52', d.group_slug, 'Voucher terima kasih mengajak teman', 'value', 'tenant', '{"t":"obj","f":[{"k":"aktif","l":"Diusulkan otomatis","s":{"t":"bool"}},{"k":"rupiah","l":"Nilai voucher","s":{"t":"rupiah","min":10000}},{"k":"hari","l":"Masa berlaku","s":{"t":"int","min":7,"max":365,"unit":"hari"}}]}'::jsonb,
       '{"aktif":true,"rupiah":100000,"hari":30}'::jsonb, d.changers, d.drafts FROM public.setting_defs d WHERE d.key = 'SET-12';--> statement-breakpoint
ALTER TABLE public.followups DROP CONSTRAINT followups_check;--> statement-breakpoint
ALTER TABLE public.followups ADD CONSTRAINT followups_check CHECK (((state = ANY (ARRAY['open'::text, 'done'::text, 'dismissed'::text])) AND ((((((((((((rule_code = 'control_due'::text) AND (source_kind = 'consultation_control'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'package_stage'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'package_expiry'::text) AND (source_kind = 'package'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'instalment_locked'::text) AND (source_kind = 'instalment_row'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'receivable'::text) AND (source_kind = 'receivable'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'plan_unselected'::text) AND (source_kind = 'care_plan'::text) AND (role_queue = 'bc'::text))) OR ((rule_code = 'no_show'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'dormant'::text) AND (source_kind = 'patient'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'reschedule_request'::text) AND (source_kind = 'appointment'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'survey_low'::text) AND (source_kind = 'survey'::text) AND (role_queue = 'cs'::text))) OR ((rule_code = 'recall'::text) AND (source_kind = 'treatment_execution'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'bc'::text)) OR ((rule_code = 'product_refill'::text) AND (source_kind = 'dispensing'::text) AND (role_queue = 'cs'::text)) OR ((rule_code = 'referral_thanks'::text) AND (source_kind = 'patient_referral'::text) AND (role_queue = 'cs'::text)) OR ((rule_code = 'member_end'::text) AND (source_kind = 'patient_member'::text) AND (role_queue = 'cs'::text))) AND (step ~ '^[a-z0-9_]{1,40}$'::text) AND ((snooze_count >= 0) AND (snooze_count <= 50)) AND (due_on >= original_due_on) AND ((assignee_staff_id IS NULL) = (assigned_at IS NULL)) AND ((state = 'open'::text) = (closed_at IS NULL)) AND ((state = 'open'::text) = (outcome IS NULL)) AND ((closed_by IS NULL) = (closed_as IS NULL)) AND ((outcome_note IS NULL) OR ((length(btrim(outcome_note)) >= 3) AND (length(btrim(outcome_note)) <= 500))) AND ((state <> 'done'::text) OR ((outcome = ANY (ARRAY['dihubungi'::text, 'jadwal_dibuat'::text, 'sudah_bayar'::text, 'tidak_tertarik'::text, 'tidak_merespons'::text, 'lainnya'::text])) AND (closed_by IS NOT NULL) AND ((outcome <> 'lainnya'::text) OR (outcome_note IS NOT NULL)))) AND ((state <> 'dismissed'::text) OR ((outcome = 'diganti'::text) AND (closed_by IS NULL)) OR ((outcome = 'dilewati'::text) AND (closed_by IS NOT NULL) AND (outcome_note IS NOT NULL)))));--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds, raisable_by_staff) VALUES
  ('referral_voucher_back', 'Voucher terima kasih ditarik: pembayaran teman yang diajak dikembalikan', '{owner,manager}', '{patient}', false);--> statement-breakpoint

-- The first visit of this patient whose money the clinic still has: what was paid and the DP on the bill, less what was given back. p_done: only a visit that is over.
CREATE FUNCTION public.patient_kept_visit(p_tenant uuid, p_patient uuid, p_done boolean) RETURNS TABLE (branch_id uuid, visit_id uuid, paid_at timestamptz)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT i.branch_id, i.visit_id, x.at FROM public.invoices i JOIN public.visits v ON v.tenant_id = i.tenant_id AND v.id = i.visit_id
    CROSS JOIN LATERAL (
      SELECT coalesce((SELECT sum(y.amount) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated), 0)
           + coalesce((SELECT sum(d.amount) FROM public.booking_deposits d JOIN public.invoice_lines l ON l.tenant_id = d.tenant_id AND l.id = d.applied_line_id
                        WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id AND d.state = 'applied'), 0)
           - coalesce((SELECT sum(r.amount) FROM public.refunds r WHERE r.tenant_id = i.tenant_id AND r.invoice_id = i.id AND r.state = 'paid'), 0) AS kept,
             coalesce((SELECT max(y.received_at) FROM public.payments y WHERE y.tenant_id = i.tenant_id AND y.invoice_id = i.id AND NOT y.is_simulated AND y.reverses_payment_id IS NULL), i.issued_at) AS at) x
   WHERE i.tenant_id = p_tenant AND i.patient_id = ANY (public.patient_cluster(p_tenant, public.patient_canonical(p_tenant, p_patient))) AND i.state = 'issued' AND x.kept > 0
     AND (NOT p_done OR v.closed_at IS NOT NULL OR v.checked_in_at < date_trunc('day', clock_timestamp() AT TIME ZONE 'Asia/Jakarta') AT TIME ZONE 'Asia/Jakarta')
   ORDER BY x.at, i.id LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_kept_visit(uuid, uuid, boolean) FROM PUBLIC;--> statement-breakpoint

-- What the task shows to who may see both names: the friend and the standard value of now.
CREATE FUNCTION public.referral_thanks_line(p_tenant uuid, p_referral uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('friend', f.full_name, 'friend_mrn', f.mrn, 'amount', (s.v ->> 'rupiah')::bigint, 'days', (s.v ->> 'hari')::integer, 'may_send', public.promo_allowed(r.tenant_id, r.inviter_id))
    FROM public.patient_referrals r JOIN public.patients f ON f.tenant_id = r.tenant_id AND f.id = public.referral_patient(r)
    CROSS JOIN LATERAL (SELECT public.followup_setting(r.tenant_id, 'SET-52', clock_timestamp()) AS v) s
   WHERE r.tenant_id = p_tenant AND r.id = p_referral AND r.may_know AND r.state = 'active'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_thanks_line(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Is this friend to be thanked for now: agreed to be named, not the inviter themself (a merge), a visit that is over and paid, not thanked yet.
CREATE FUNCTION public.referral_thanks_due(r public.patient_referrals) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.state = 'active' AND r.may_know AND public.referral_patient(r) IS NOT NULL AND public.referral_patient(r) <> public.patient_canonical(r.tenant_id, r.inviter_id)
     AND NOT public.referral_thanked(r.tenant_id, public.referral_patient(r)) AND EXISTS (SELECT 1 FROM public.patient_kept_visit(r.tenant_id, public.referral_patient(r), true))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_thanks_due(public.patient_referrals) FROM PUBLIC;--> statement-breakpoint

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
     OR p_rule IS NOT NULL AND p_rule NOT IN ('control_due','package_stage','package_expiry','instalment_locked','receivable','plan_unselected','no_show','dormant','reschedule_request','survey_low','recall','product_refill','member_end','referral_thanks') THEN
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
    'thanks', CASE WHEN f.rule_code = 'referral_thanks' AND v.identity THEN public.referral_thanks_line(f.tenant_id, f.source_id) END,
    'original_due_on', f.original_due_on, 'due_on', f.due_on, 'snooze_count', f.snooze_count,
    'due_today', f.state = 'open' AND f.due_on = p_today, 'overdue', f.state = 'open' AND f.due_on < p_today,
    'state', f.state, 'outcome', f.outcome,
    'outcome_note', CASE WHEN p_role IN ('owner','central_cs','manager','bc','finance') THEN f.outcome_note END,
    'closed_at', f.closed_at, 'created_at', f.created_at)
  FROM v
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.voucher_give(p_key text, p_patient uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  c public.promo_codes;
  r public.patient_referrals;
  v_patient uuid;
  v_branches uuid[];
  v_amount bigint;
  v_min bigint;
  v_cap smallint;
  v_set jsonb;
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
  v_to date;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  v_set := public.setting_value_at('SET-12', NULL, clock_timestamp()); -- after the lock: a limit changed a moment ago holds
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not give a voucher' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the cashier is not available now' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.promo_codes x WHERE x.tenant_id = a.tenant_id AND x.command_key = p_key;
  IF c.id IS NOT NULL THEN
    RETURN jsonb_build_object('voucher_id', c.id, 'code', c.code);
  END IF;
  IF coalesce(p_key, '') !~ '^[A-Za-z0-9_.:-]{8,120}$' OR jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'amount' - 'reason' - 'note' - 'valid_to' - 'branch_ids' - 'min_spend' - 'referral_id' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'amount') IS DISTINCT FROM 'number' OR (p ->> 'amount') !~ '^\d{1,13}$'
     OR coalesce(jsonb_typeof(p -> 'min_spend'), 'null') <> 'null' AND (jsonb_typeof(p -> 'min_spend') <> 'number' OR (p ->> 'min_spend') !~ '^\d{1,13}$')
     OR coalesce(p ->> 'valid_to', '') !~ '^\d{4}-\d{2}-\d{2}$' OR coalesce(jsonb_typeof(p -> 'branch_ids'), 'array') <> 'array'
     OR coalesce(p ->> 'referral_id', '00000000-0000-0000-0000-000000000000') !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x WHERE x !~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher' USING ERRCODE = '22023';
  END IF;
  v_amount := (p ->> 'amount')::bigint;
  v_min := (p ->> 'min_spend')::bigint;
  BEGIN
    v_to := (p ->> 'valid_to')::date;
  EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_date' USING ERRCODE = '22023';
  END;
  IF v_to NOT BETWEEN v_today AND v_today + 366 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_date' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p ->> 'reason', '') NOT IN ('maaf','ulang_tahun','terima_kasih','ajak_teman','lain') OR p ->> 'reason' = 'lain' AND length(btrim(coalesce(p ->> 'note', ''))) < 3 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_reason' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  v_branches := ARRAY(SELECT DISTINCT x::uuid FROM jsonb_array_elements_text(coalesce(p -> 'branch_ids', '[]'::jsonb)) x);
  IF EXISTS (SELECT 1 FROM unnest(v_branches) x WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = x)) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  -- rule 39 holds when it is given too: a manager gives within SET-12 and at the own branch; above it the owner gives
  IF a.role = 'manager' THEN
    v_cap := least(coalesce((v_set ->> 'manajer_persen')::int, 10), 100);
    IF v_cap < 1 OR v_amount > coalesce((v_set ->> 'manajer_rupiah')::bigint, 500000) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: voucher_limit' USING ERRCODE = '42501';
    END IF;
    v_branches := ARRAY[a.branch_id];
  END IF;
  IF (p ->> 'reason' = 'ajak_teman') IS DISTINCT FROM (p ->> 'referral_id' IS NOT NULL) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher_reason' USING ERRCODE = '22023';
  END IF;
  IF p ->> 'referral_id' IS NOT NULL THEN
    SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'referral_id')::uuid AND x.state = 'active' FOR UPDATE;
    IF r.id IS NULL OR public.patient_canonical(a.tenant_id, r.inviter_id) <> v_patient OR public.referral_patient(r) = v_patient THEN -- a merge can make both one person
      RAISE EXCEPTION 'ERR_NOT_FOUND: referral not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT r.may_know OR NOT EXISTS (SELECT 1 FROM public.patient_kept_visit(a.tenant_id, public.referral_patient(r), false)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_not_ready' USING ERRCODE = '55000';
    END IF;
    IF public.referral_thanked(a.tenant_id, public.referral_patient(r)) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_thanked' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.promo_codes (tenant_id, code, quota, command_key, created_by, created_as, patient_id, voucher_reason, voucher_note, referral_id)
    VALUES (a.tenant_id, 'VCR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), 1, p_key, a.staff_id, a.role, v_patient, p ->> 'reason', NULLIF(btrim(coalesce(p ->> 'note', '')), ''), r.id)
    RETURNING * INTO c;
    INSERT INTO public.promo_code_versions (tenant_id, promo_id, version, valid_from, valid_to, discount_kind, discount_value, item_ids, branch_ids, min_spend, cap_pct, command_key, created_by, created_as)
    VALUES (a.tenant_id, c.id, 1, v_today, v_to, 'rupiah', v_amount, '{}', v_branches, v_min, v_cap, p_key || ':v1', a.staff_id, a.role);
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: voucher' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'patient_voucher', c.id, 'success', 'voucher_given');
  RETURN jsonb_build_object('voucher_id', c.id, 'code', c.code);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.patient_vouchers(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_patient uuid;
  v_set jsonb := public.setting_value_at('SET-12', NULL, clock_timestamp());
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('owner','manager','fo_cashier','finance','auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read vouchers' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients x WHERE x.tenant_id = a.tenant_id AND x.id = p_patient) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  v_patient := public.patient_canonical(a.tenant_id, p_patient);
  RETURN jsonb_build_object('can_give', a.role IN ('owner','manager'), 'today', v_today,
    'standard', CASE WHEN a.role IN ('owner','manager') AND (public.followup_setting(a.tenant_id, 'SET-52', clock_timestamp()) ->> 'aktif')::boolean THEN public.followup_setting(a.tenant_id, 'SET-52', clock_timestamp()) - 'aktif' END,
    'limit', CASE WHEN a.role = 'manager' THEN jsonb_build_object('rupiah', coalesce((v_set ->> 'manajer_rupiah')::bigint, 500000), 'percent', coalesce((v_set ->> 'manajer_persen')::int, 10)) END,
    -- a text may only be sent to who agreed to promo messages; otherwise it is printed at the counter
    'may_send', public.promo_allowed(a.tenant_id, v_patient),
    'branches', CASE WHEN a.role = 'owner' THEN (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY b.name, b.id) FROM public.branches b WHERE b.tenant_id = a.tenant_id) ELSE '[]'::jsonb END,
    'friends', CASE WHEN a.role IN ('owner','manager') THEN coalesce((SELECT jsonb_agg(jsonb_build_object('referral_id', r.id, 'name', f.full_name, 'mrn', f.mrn) ORDER BY r.recorded_at, r.id)
        FROM public.patient_referrals r JOIN public.patients f ON f.tenant_id = r.tenant_id AND f.id = public.referral_patient(r)
       WHERE r.tenant_id = a.tenant_id AND r.state = 'active' AND r.may_know AND r.inviter_id = ANY (public.patient_cluster(a.tenant_id, v_patient))
         AND EXISTS (SELECT 1 FROM public.patient_kept_visit(r.tenant_id, f.id, false))
         AND f.id <> v_patient AND NOT public.referral_thanked(r.tenant_id, f.id)
         AND NOT EXISTS (SELECT 1 FROM public.patient_referrals o WHERE o.tenant_id = r.tenant_id AND o.state = 'active' AND o.may_know AND o.id < r.id
                            AND o.inviter_id = ANY (public.patient_cluster(a.tenant_id, v_patient)) AND public.referral_patient(o) = f.id)), '[]'::jsonb) ELSE '[]'::jsonb END,
    'vouchers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'amount', v.discount_value, 'cap_pct', v.cap_pct, 'min_spend', v.min_spend, 'valid_to', v.valid_to,
          'reason', public.voucher_reason_text(c.voucher_reason, c.voucher_note), 'given_by', s.display_name, 'given_at', c.created_at,
          'branches', coalesce((SELECT jsonb_agg(b.name ORDER BY b.name) FROM public.branches b WHERE b.tenant_id = v.tenant_id AND b.id = ANY (v.branch_ids)), '[]'::jsonb),
          'state', CASE WHEN c.used > 0 THEN 'used' WHEN NOT c.active THEN 'withdrawn' WHEN v.valid_to < v_today THEN 'expired' ELSE 'active' END,
          'can_withdraw', c.used = 0 AND c.active AND (a.role = 'owner' OR a.role = 'manager' AND c.created_as = 'manager' AND a.branch_id = ANY (v.branch_ids))) ORDER BY c.created_at DESC, c.id DESC)
        FROM public.promo_codes c JOIN public.promo_code_versions v ON v.tenant_id = c.tenant_id AND v.promo_id = c.id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.created_by
       WHERE c.tenant_id = a.tenant_id AND c.patient_id = ANY (public.patient_cluster(a.tenant_id, v_patient))), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- One press: the standard value of SET-52. voucher_give holds the roles, the limits, the replay and once per friend.
CREATE FUNCTION public.referral_thank(p_key text, p_referral uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  r public.patient_referrals;
  s jsonb;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role NOT IN ('owner','manager') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not give a voucher' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.patient_referrals x WHERE x.tenant_id = a.tenant_id AND x.id = p_referral;
  IF r.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: referral not found' USING ERRCODE = 'P0002';
  END IF;
  s := public.followup_setting(a.tenant_id, 'SET-52', clock_timestamp());
  IF NOT coalesce((s ->> 'aktif')::boolean, false) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: referral_thanks_off' USING ERRCODE = '55000';
  END IF;
  RETURN public.voucher_give(p_key, r.inviter_id, jsonb_build_object('amount', (s ->> 'rupiah')::bigint, 'reason', 'ajak_teman', 'referral_id', r.id,
      'valid_to', ((clock_timestamp() AT TIME ZONE 'Asia/Jakarta')::date + (s ->> 'hari')::integer)::text))
    || jsonb_build_object('patient_id', public.patient_canonical(a.tenant_id, r.inviter_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_thank(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.referral_thank(text, uuid) TO clinic_app;--> statement-breakpoint

-- A voucher given for a friend, by the task or by hand, closes every task about that friend.
CREATE FUNCTION public.promo_codes_thanks_given() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  f public.followups;
BEGIN
  FOR f IN UPDATE public.followups t SET state = 'done', outcome = 'lainnya', outcome_note = 'Voucher ' || NEW.code || ' diberikan', closed_by = NEW.created_by, closed_as = NEW.created_as,
                  closed_at = NEW.created_at, updated_at = NEW.created_at
            WHERE t.tenant_id = NEW.tenant_id AND t.rule_code = 'referral_thanks' AND t.state = 'open' AND EXISTS (
                  SELECT 1 FROM public.patient_referrals o JOIN public.patient_referrals n ON n.tenant_id = o.tenant_id AND n.id = NEW.referral_id
                   WHERE o.tenant_id = t.tenant_id AND o.id = t.source_id AND public.referral_patient(o) = public.referral_patient(n)) RETURNING t.* LOOP
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, staff_id, acting_role, occurred_at, payload)
    VALUES (f.tenant_id, f.branch_id, 'FollowUpClosed', 'followup', f.id, NEW.created_by, NEW.created_as, NEW.created_at,
            jsonb_build_object('followup_id', f.id, 'patient_id', f.patient_id, 'rule_code', f.rule_code, 'outcome', f.outcome));
  END LOOP;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.promo_codes_thanks_given() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER promo_codes_thanks_given AFTER INSERT ON public.promo_codes FOR EACH ROW WHEN (NEW.referral_id IS NOT NULL) EXECUTE FUNCTION public.promo_codes_thanks_given();--> statement-breakpoint
ALTER TABLE public.promo_codes ENABLE ALWAYS TRIGGER promo_codes_thanks_given;--> statement-breakpoint

-- Money of the friend went back: nothing of a visit is left paid, so an unused thank-you is taken back and an open task falls away. A used one stays.
CREATE FUNCTION public.referral_thanks_back(p_tenant uuid, p_friend uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c record;
  v_friend uuid := public.patient_canonical(p_tenant, p_friend);
  v_now timestamptz := clock_timestamp();
  v_n integer := 0;
BEGIN
  IF v_friend IS NULL OR EXISTS (SELECT 1 FROM public.patient_kept_visit(p_tenant, v_friend, false)) THEN
    RETURN 0;
  END IF;
  UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
   WHERE f.tenant_id = p_tenant AND f.rule_code = 'referral_thanks' AND f.state = 'open'
     AND EXISTS (SELECT 1 FROM public.patient_referrals r WHERE r.tenant_id = f.tenant_id AND r.id = f.source_id AND public.referral_patient(r) = v_friend);
  FOR c IN SELECT p.id, p.patient_id, p.created_as, (SELECT v.branch_ids[1] FROM public.promo_code_versions v WHERE v.tenant_id = p.tenant_id AND v.promo_id = p.id) AS branch_id
             FROM public.promo_codes p JOIN public.patient_referrals r ON r.tenant_id = p.tenant_id AND r.id = p.referral_id
            WHERE p.tenant_id = p_tenant AND p.active AND p.used = 0 AND public.referral_patient(r) = v_friend FOR UPDATE OF p LOOP
    UPDATE public.promo_codes SET active = false WHERE tenant_id = p_tenant AND id = c.id;
    IF public.app_staff_id() IS NOT NULL THEN
      PERFORM public.audit_append('settings_change', 'patient_voucher', c.id, 'success', 'voucher_withdrawn_refund');
    END IF;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id)
    VALUES (p_tenant, 'referral_voucher_back', c.created_as, CASE WHEN c.created_as = 'manager' THEN c.branch_id END, 'patient', public.patient_canonical(p_tenant, c.patient_id));
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_thanks_back(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.refunds_thanks_back() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.patient_referrals r WHERE r.tenant_id = NEW.tenant_id) THEN
    PERFORM public.referral_thanks_back(NEW.tenant_id, i.patient_id) FROM public.invoices i WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.invoice_id AND i.patient_id IS NOT NULL;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refunds_thanks_back() FROM PUBLIC;--> statement-breakpoint
-- deferred: the money of one command is written in more than one row
CREATE CONSTRAINT TRIGGER refunds_thanks_back AFTER INSERT OR UPDATE OF state ON public.refunds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.state = 'paid' AND NEW.invoice_id IS NOT NULL) EXECUTE FUNCTION public.refunds_thanks_back();--> statement-breakpoint
ALTER TABLE public.refunds ENABLE ALWAYS TRIGGER refunds_thanks_back;--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payments_thanks_back AFTER INSERT ON public.payments DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.reverses_payment_id IS NOT NULL) EXECUTE FUNCTION public.refunds_thanks_back();--> statement-breakpoint
ALTER TABLE public.payments ENABLE ALWAYS TRIGGER payments_thanks_back;--> statement-breakpoint

-- The scan of one clinic (worker, unbound): a task for every friend to be thanked for whose visit was paid in the last 30 days; an open task that no longer holds falls away.
CREATE FUNCTION public.referral_thanks_scan_tenant(p_tenant uuid, p_today date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET lock_timeout = '15s' SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r public.patient_referrals;
  k record;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_n integer := 0;
BEGIN
  IF public.app_tenant_id() IS NOT NULL OR public.app_staff_id() IS NOT NULL THEN
    RAISE EXCEPTION 'referral_thanks_scan runs on an unbound worker connection only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenants_registry tr WHERE tr.id = p_tenant AND tr.lifecycle_state IN ('onboarding','live','suspended'))
     OR NOT EXISTS (SELECT 1 FROM public.patient_referrals x WHERE x.tenant_id = p_tenant AND x.may_know AND x.state = 'active')
        AND NOT EXISTS (SELECT 1 FROM public.followups f WHERE f.tenant_id = p_tenant AND f.rule_code = 'referral_thanks' AND f.state = 'open') THEN
    RETURN 0;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || p_tenant::text, 0));
  UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
   WHERE f.tenant_id = p_tenant AND f.rule_code = 'referral_thanks' AND f.state = 'open'
     AND NOT EXISTS (SELECT 1 FROM public.patient_referrals x WHERE x.tenant_id = f.tenant_id AND x.id = f.source_id AND public.referral_thanks_due(x));
  IF NOT coalesce((public.followup_setting(p_tenant, 'SET-52', v_now) ->> 'aktif')::boolean, false) THEN
    RETURN 0;
  END IF;
  FOR r IN SELECT * FROM public.patient_referrals x WHERE x.tenant_id = p_tenant AND x.may_know AND x.state = 'active' ORDER BY x.recorded_at, x.id LOOP
    -- one task per friend, whichever record it was written on
    CONTINUE WHEN EXISTS (SELECT 1 FROM public.followups f JOIN public.patient_referrals o ON o.tenant_id = f.tenant_id AND o.id = f.source_id
                           WHERE f.tenant_id = p_tenant AND f.rule_code = 'referral_thanks' AND public.referral_patient(o) = public.referral_patient(r));
    CONTINUE WHEN NOT public.referral_thanks_due(r);
    SELECT * INTO k FROM public.patient_kept_visit(p_tenant, public.referral_patient(r), true);
    CONTINUE WHEN k.paid_at < v_now - interval '30 days';
    v_today := coalesce(p_today, public.followup_branch_today(p_tenant, k.branch_id, v_now));
    v_n := v_n + public.followup_create(p_tenant, k.branch_id, r.inviter_id, 'referral_thanks', 'patient_referral', r.id, 'd0', 'cs', NULL, v_today, v_now);
  END LOOP;
  RETURN v_n;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.referral_thanks_scan_tenant(uuid, date) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.referral_thanks_scan_tenant(uuid, date) TO clinic_app;--> statement-breakpoint
-- public_site_reserved_slugs (on 0480): 'cek-online', the staff page of 0518, is no address of a clinic (parity: src/lib/hosts.ts).
CREATE OR REPLACE FUNCTION public.public_site_reserved_slugs() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT ARRAY[
    'aftercare','antrean','api','apotek','audit','ekspor','hari-ini','jadwal',
    'jadwal-staf','kampanye','kasir','katalog','keluhan','kepatuhan','keuangan',
    'komisi','laporan','layanan','lead','logbook','masuk','otomasi','pasien',
    'pasienku','pembelian','pemeriksaan','pendampingan','pengaturan','pengguna-akses',
    'permintaan','persetujuan','persetujuan-tindakan','pesan','piutang','privasi',
    'ringkasan','ruang','satusehat','saya','simulasi','situs','staf','stok',
    'templat','vendor','verifikasi','terkunci','aktifkan-2fa','dev','undangan','layar-antrean',
    'media','klinikmu','ajukan-demo','pelimpahan','salinan-rekam-medis',
    'login','signin','sign-in','lupa-password','lupa-kata-sandi','forgot-password','reset-password',
    'daftar','register','signup','sign-up',
    'www','cname','asal','app','booking','admin','mail','stg','staging','status','ns1','ns2','mx','smtp','imap','pop','ftp','webmail',
    'autodiscover','autoconfig','cdn','static','assets','help','bantuan','support','dukungan','blog','docs','demo','test','m','pay','bayar',
    'webhook','klinik','pratinjau','daftar-cadangan','layar-kehadiran','cek-online'
  ]::text[];
$$;
