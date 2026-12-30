-- 0668_vendor_home_three_matters: add open billing reviews, untold personal-data incidents, and missing transfer bank account to vendor_home_queue.
-- Expand-only; R3 (vendor rights), REVIEW_REQUIRED.
-- Newest body before this file: vendor_home_queue 0660.
CREATE OR REPLACE FUNCTION public.vendor_home_queue(p_staff uuid, p_roles text[], p_now timestamp with time zone)
 RETURNS TABLE(kind text, object_id uuid, tenant_id uuid, since timestamp with time zone, due date, n integer, detail text, waits boolean)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  WITH me AS (SELECT 'platform_owner' = ANY (p_roles) AS po, 'onboarding' = ANY (p_roles) AS onb, 'vendor_finance' = ANY (p_roles) AS fin,
                     (p_now AT TIME ZONE 'Asia/Jakarta')::date AS today)
  SELECT 'lifecycle'::text, q.id, q.tenant_id, q.requested_at, NULL::date, 1, q.kind::text, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
  UNION ALL -- 0554: another name for a clinic that has had a bill, asked by one and approved by another
  SELECT 'clinic_name', c.id, c.tenant_id, c.requested_at, NULL, 1, NULL, c.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_name_changes c WHERE c.state = 'pending' AND (me.po OR c.requested_by = p_staff)
  UNION ALL -- approved, but the system could not apply it; gone once the same clinic has a newer request
  SELECT 'lifecycle_stuck', q.id, q.tenant_id, q.decided_at, NULL, 1, q.kind, false
    FROM me, public.vendor_requests q
   WHERE q.state = 'approved' AND q.consumed_at IS NULL AND q.kind IN ('suspension','reactivation','exit','closure') AND (me.po OR q.requested_by = p_staff)
     AND q.decided_at > p_now - interval '60 days'
     AND coalesce(public.vendor_lifecycle_block(q.id, p_now), 'none') NOT IN ('none','superseded','not_a_step','not_lifecycle')
     AND NOT public.vendor_lifecycle_superseded(q.id) -- _block names an old refusal or a lapsed approval first
     AND NOT EXISTS (SELECT 1 FROM public.vendor_requests z WHERE z.tenant_id = q.tenant_id AND z.requested_at > q.requested_at
                        AND z.kind IN ('suspension','reactivation','exit','closure') AND z.state IN ('pending','approved'))
  UNION ALL
  SELECT 'owner_invite', i.id, i.tenant_id, i.requested_at, NULL, 1, NULL, i.requested_by = p_staff OR NOT me.po
    FROM me, public.tenant_owner_invitations i WHERE i.state = 'pending' AND (me.po OR me.onb AND i.requested_by = p_staff)
  UNION ALL -- the last invitation ran out and the clinic still has no Owner
  SELECT 'owner_invite_expired', i.id, i.tenant_id, i.expires_at, NULL, 1, NULL, false
    FROM me, public.tenants_registry r
    CROSS JOIN LATERAL (SELECT x.* FROM public.tenant_owner_invitations x WHERE x.tenant_id = r.id ORDER BY x.requested_at DESC, x.id DESC LIMIT 1) i
   WHERE (me.po OR me.onb) AND r.lifecycle_state IN ('provisioning','onboarding') AND i.state IN ('issued','expired') AND i.expires_at <= p_now
     AND NOT public.tenant_has_role(r.id, 'owner')
  UNION ALL
  SELECT 'billing_request', q.id, q.tenant_id, q.requested_at, NULL, 1, q.kind, q.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_requests q
   WHERE q.state = 'pending' AND q.kind IN ('server_fee_change','invoice_waiver') AND (me.po OR me.fin AND q.requested_by = p_staff)
  UNION ALL
  SELECT 'billing_value', d.id, NULL, d.requested_at, NULL, 1, d.kind, d.requested_by = p_staff OR NOT me.po
    FROM me, public.vendor_billing_decisions d WHERE d.state = 'pending' AND (me.po OR me.fin AND d.requested_by = p_staff)
  UNION ALL
  SELECT 'transfer', b.id, b.tenant_id, b.recorded_at, NULL, 1, NULL, b.recorded_by = p_staff OR NOT me.po
    FROM me, public.vendor_bank_transfers b WHERE b.state = 'recorded' AND (me.po OR me.fin AND b.recorded_by = p_staff)
  UNION ALL
  SELECT 'slip', b.id, b.tenant_id, b.submitted_at, NULL, 1, NULL, false
    FROM me, public.vendor_withholding_slips b WHERE b.state = 'submitted' AND me.fin
  UNION ALL -- a clinic that works and has never had a bill: a person issues the first one
  SELECT 'first_bill', NULL, r.id, (SELECT min(e.at) FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live'), NULL, 1, NULL, false
    FROM me, public.tenants_registry r
   WHERE (me.fin OR me.po) AND r.lifecycle_state IN ('live','suspended')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_invoices v WHERE v.tenant_id = r.id)
     AND EXISTS (SELECT 1 FROM public.vendor_billing_plan_tenant(r.id, p_now))
  UNION ALL
  SELECT 'bill_overdue', NULL, v.tenant_id, NULL, min(v.due_date), count(*)::int, NULL, false
    FROM me, public.vendor_invoices v WHERE (me.fin OR me.po) AND v.state = 'issued' AND v.due_date < me.today AND public.vendor_invoice_payable(v.id, me.today) > 0 GROUP BY v.tenant_id
  UNION ALL -- 0668: open billing reviews, one matter per clinic; Keuangan closes them (0660), a Pemilik Platform sees that they wait
  SELECT 'billing_review', NULL, x.tenant_id, min(x.since), NULL, count(*)::int, NULL, NOT me.fin
    FROM me, (SELECT v.tenant_id, coalesce((SELECT max(e.at) FROM public.vendor_billing_review_events e WHERE e.review_id = v.id), v.created_at) AS since
                FROM public.vendor_billing_reviews v WHERE public.vendor_billing_review_step(v.id) % 2 = 0) x
   WHERE me.fin OR me.po GROUP BY x.tenant_id, me.fin
  UNION ALL
  SELECT 'demo_new', NULL, NULL, min(a.created_at), NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a WHERE (me.po OR me.onb) AND a.state = 'baru' AND a.cleared_at IS NULL HAVING count(*) > 0
  UNION ALL -- the applicant is told at least 3 x 24 hours before the data is cleared; a week is left for it (0334)
  SELECT 'demo_tell', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.site_demo_applications a
   WHERE (me.po OR me.onb) AND a.state <> 'jadi_tenant' AND a.cleared_at IS NULL AND (a.clearing_told_at IS NULL OR a.clearing_told_at < a.state_changed_at)
     AND a.state_changed_at <= p_now - make_interval(months => coalesce(public.data_clearing_months('demo_application', me.today), 12)) + interval '7 days'
  HAVING count(*) > 0
  UNION ALL -- clinics that need a look (the same rule as the list on Beranda, Kesehatan Sistem and Klinik), as one matter; lazy: reads every clinic for each page of the console, keep the tone on the clinic past a few hundred
  SELECT 'trouble', NULL, NULL, min(p_now - make_interval(secs => x.oldest)), NULL, count(*)::int, NULL, false
    FROM (SELECT (SELECT max((e.j ->> 'oldest_seconds')::numeric)::double precision FROM jsonb_array_elements(y.j) AS e(j) WHERE e.j ->> 'tone' IN ('alert','warning')) AS oldest
            FROM (SELECT public.vendor_tenant_health_reasons(r.id, p_now) AS j FROM public.tenants_registry r
                   WHERE r.lifecycle_state <> 'closed' AND p_roles && ARRAY['platform_owner','support']) y
           WHERE y.j @> '[{"tone":"alert"}]' OR y.j @> '[{"tone":"warning"}]') x
  HAVING count(*) > 0
  UNION ALL -- our own server: no sign of the worker for 5 minutes, no backup for 26 hours, or never one (OBS-4)
  SELECT 'server_watch', NULL, NULL, x.last, NULL, 1, x.what, false
    FROM (SELECT 'worker'::text AS what, (SELECT max(b.beat_at) FROM public.ops_worker_heartbeats b) AS last, interval '5 minutes' AS most
          UNION ALL SELECT 'backup', (SELECT max(b.finished_at) FROM public.ops_backup_runs b), interval '26 hours') x
   WHERE p_roles && ARRAY['platform_owner','support'] AND (x.last IS NULL OR x.last < p_now - x.most)
  UNION ALL -- after a week and after a month somebody asks the clinic how it goes; gone with a note written since, or two weeks later
  SELECT 'opened', NULL, x.id, x.at + make_interval(days => x.d), NULL, 1, x.d::text, false
    FROM me, (SELECT r.id, l.at, CASE WHEN l.at <= p_now - interval '30 days' THEN 30 ELSE 7 END AS d
                FROM public.tenants_registry r
               CROSS JOIN LATERAL (SELECT min(e.at) AS at FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live') l
               WHERE r.lifecycle_state = 'live' AND l.at <= p_now - interval '7 days') x
   WHERE (me.po OR me.onb) AND x.at > p_now - make_interval(days => x.d + 14)
     AND NOT EXISTS (SELECT 1 FROM public.vendor_clinic_notes c WHERE c.tenant_id = x.id AND c.withdrawn_at IS NULL AND c.at >= x.at + make_interval(days => x.d))
  UNION ALL -- a clinic that opened the app on fewer than 3 of the last 7 days, until a note of this week says why
  SELECT 'little_used', NULL, x.id, NULL, NULL, 1, x.used::text, false
    FROM me, (SELECT r.id, public.vendor_tenant_used_days(r.id, p_now) AS used FROM public.tenants_registry r
               WHERE r.lifecycle_state = 'live' AND p_roles && ARRAY['platform_owner','onboarding']
                 AND EXISTS (SELECT 1 FROM (SELECT min(e.at) AS at FROM public.tenant_lifecycle_events e WHERE e.tenant_id = r.id AND e.to_state = 'live') l
                              WHERE l.at <= p_now - interval '21 days' AND l.at NOT BETWEEN p_now - interval '44 days' AND p_now - interval '30 days') -- not beside 'opened'
                 AND NOT EXISTS (SELECT 1 FROM public.vendor_clinic_notes c WHERE c.tenant_id = r.id AND c.withdrawn_at IS NULL AND c.at > p_now - interval '7 days')) x
   WHERE (me.po OR me.onb) AND x.used < 3
  UNION ALL -- 7 days without a change is our own limit (VENDOR-PLAN 5)
  SELECT 'prep_still', NULL, NULL, min(x.at), NULL, count(*)::int, NULL, false
    FROM me, (SELECT (public.vendor_clinic_stage(r.id, p_now) ->> 'changed_at')::timestamptz AS at
                FROM public.tenants_registry r WHERE r.lifecycle_state IN ('provisioning','onboarding')) x
   WHERE (me.po OR me.onb) AND x.at < p_now - interval '7 days' HAVING count(*) > 0
  UNION ALL
  SELECT 'support', s.id, s.tenant_id, s.requested_at, NULL, 1, NULL, true
    FROM public.support_sessions s JOIN public.tenants_registry r ON r.id = s.tenant_id AND r.lifecycle_state <> 'closed'
   WHERE s.state = 'pending_approval' AND s.opened_by = p_staff AND p_roles && ARRAY['platform_owner','onboarding','support','vendor_auditor']
  UNION ALL
  SELECT 'evidence', NULL, NULL, e.updated_at, NULL, 1, e.obligation_key,
         (SELECT a.staff_id FROM public.vendor_actions a WHERE a.action = 'evidence_submit' AND a.outcome = 'success' AND a.reason_code = e.obligation_key
           ORDER BY a.seq DESC LIMIT 1) IS NOT DISTINCT FROM p_staff
    FROM me, public.vendor_evidence_items e WHERE me.po AND e.state = 'submitted'
  UNION ALL -- no clinic can start while KlinikMu's own profile is incomplete, or nobody holds Keuangan beside a Pemilik Platform (Profil says which)
  SELECT 'profile', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, unnest(public.vendor_go_live_blockers()) b(code) WHERE me.po HAVING count(*) > 0
  UNION ALL -- two people are needed for every approval
  SELECT 'approvers', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me, (SELECT count(*)::int AS n FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id
               WHERE s.state = 'active' AND u.two_factor_enabled
                 AND EXISTS (SELECT 1 FROM public.vendor_staff_roles r WHERE r.staff_id = s.id AND r.role = 'platform_owner')) x
   WHERE me.po AND x.n < 2
  UNION ALL -- 0660: nobody can record a transfer or a tax invoice (the rule of the page Tim); who invites and gives roles acts
  SELECT 'finance_missing', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me WHERE me.po AND NOT EXISTS (SELECT 1 FROM public.vendor_staff s JOIN public.auth_user u ON u.id = s.account_id JOIN public.vendor_staff_roles r ON r.staff_id = s.id
                                         WHERE s.state = 'active' AND u.two_factor_enabled AND r.role = 'vendor_finance')
  UNION ALL -- 0668: a clinic exists and has no account to transfer to; a pending one is the matter billing_value
  SELECT 'bank_account_missing', NULL, NULL, NULL, NULL, 1, NULL, false
    FROM me WHERE (me.fin OR me.po) AND EXISTS (SELECT 1 FROM public.tenants_registry r WHERE r.lifecycle_state <> 'closed')
     AND NOT EXISTS (SELECT 1 FROM public.vendor_billing_decisions d WHERE d.kind = 'bank_account' AND d.state IN ('approved','pending'))
  UNION ALL -- an incident that is not over, and any notice whose planned end has passed while clinics still read it
  SELECT 'notice', p.id, NULL, coalesce(CASE WHEN p.ends_at < p_now THEN p.ends_at END, p.published_at), NULL, 1, CASE WHEN p.ends_at < p_now THEN 'late' ELSE p.kind END, false
    FROM me, public.platform_notices p
   WHERE (me.po OR 'support' = ANY (p_roles)) AND p.published_at IS NOT NULL AND p.closed_at IS NULL AND (p.kind = 'incident' OR p.ends_at < p_now)
  UNION ALL -- 0668: personal data is concerned and the clinic was not told yet; it stays after the repair, until the record says told, or says no personal data
  SELECT 'notice_untold', p.id, NULL, p.known_at, NULL, 1, NULL, false
    FROM me, public.platform_notices p
   WHERE (me.po OR 'support' = ANY (p_roles)) AND p.published_at IS NOT NULL AND p.personal_data AND p.told_at IS NULL
  UNION ALL -- a notice to every clinic is published by a Pemilik Platform
  SELECT 'notice_draft', p.id, NULL, p.created_at, NULL, 1, NULL, false
    FROM me, public.platform_notices p WHERE me.po AND p.state = 'draft' AND p.audience = 'all'
  UNION ALL -- every 90 days (0400); nobody reviews himself
  SELECT 'access_review', NULL, NULL, NULL, NULL, count(*)::int, NULL, false
    FROM me, public.vendor_staff v WHERE me.po AND v.id <> p_staff AND public.vendor_access_review_due(v.id) HAVING count(*) > 0
  UNION ALL -- 0415: account recovery through KlinikMu
  SELECT CASE q.state WHEN 'wanted' THEN 'recovery_wanted' WHEN 'used' THEN 'recovery_used' ELSE 'recovery' END, q.id, q.tenant_id,
         coalesce(CASE WHEN q.state = 'used' THEN q.closed_at END, q.asked_at, q.created_at), NULL, 1, NULL, q.state = 'checked' AND (NOT me.po OR q.asked_by = p_staff)
    FROM me, public.platform_recovery_requests q
   WHERE (q.state = 'wanted' AND q.expires_at > p_now AND (me.po OR me.onb OR 'support' = ANY (p_roles))
      OR q.state = 'checked' AND q.expires_at > p_now AND (me.po OR (me.onb OR 'support' = ANY (p_roles)) AND q.asked_by = p_staff)
      OR q.state = 'used' AND q.reviewed_at IS NULL AND me.po)
     AND q.account_id <> (SELECT v.account_id FROM public.vendor_staff v WHERE v.id = p_staff)
  UNION ALL -- own domains of clinics: a step at Cloudflare by one of us, the second person, a broken one
  SELECT x.kind, NULL, NULL, min(x.since), NULL, count(*)::int, NULL, x.kind = 'domain_confirm' AND bool_and(x.mine)
    FROM (SELECT CASE public.site_domain_step(h) WHEN 'look' THEN 'domain_look' WHEN 'confirm' THEN 'domain_confirm' WHEN 'record' THEN 'domain_step' WHEN 'clean' THEN 'domain_step' END AS kind,
                 CASE WHEN h.state = 'checking' THEN coalesce(h.hand_at, h.state_since) ELSE h.state_since END AS since, h.hand_by = p_staff AS mine FROM me, public.site_hostnames h
           WHERE h.kind = 'own' AND (me.po OR me.onb OR 'support' = ANY (p_roles))) x
   WHERE x.kind IS NOT NULL GROUP BY x.kind;
END
$function$;
