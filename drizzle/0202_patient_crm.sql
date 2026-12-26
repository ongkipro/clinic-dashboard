-- Wave 70 lane patient-crm (PLAN ranks 4, 21, 22, 23). Expand-only: one index, one nullable column (conversations.closed_at) with its trigger, no
-- policy change. Latest bodies copied: complaint_flag_do 0106, inbox_list 0105, followup_list and treatment_executions_followup_recall 0178 (no later
-- migration redefines them). Grants survive CREATE OR REPLACE.
--
-- Triage (owner decision 2026-12-23): a new clinical complaint has no preselected triage; the staff choose it. complaint_flag_do, the shared
-- body of every complaint path (visit, staff report, pharmacist, inbox message), refuses a klinis complaint without one (triage_required)
-- instead of storing 'kuning'. Supersedes that default of DEC-066. Existing complaints are untouched.
-- A staff report that names a visit is the report of a low survey score (the visit's own complaint is a visit_note): while one is unresolved a
-- second is refused (already_flagged), as complaint_flag_from_message does per message. The callers hold the tenant's staff_access lock.
CREATE OR REPLACE FUNCTION public.complaint_flag_do(a record, p_patient uuid, p_branch uuid, p_visit uuid, p_message uuid, p_source text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_kind text := p ->> 'kind';
  v_triage text;
  v_id uuid;
  v_now timestamptz;
  v_event uuid;
  r text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'summary' - 'triage' - 'category' <> '{}'::jsonb
     OR coalesce(v_kind, '') NOT IN ('klinis','layanan')
     OR jsonb_typeof(p -> 'summary') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'summary')) NOT BETWEEN 3 AND 1000
     OR v_kind = 'klinis' AND (p ? 'category' OR p ? 'triage' AND coalesce(p ->> 'triage', '') NOT IN ('merah','kuning','hijau'))
     OR v_kind = 'layanan' AND (p ? 'triage' OR coalesce(p ->> 'category', '') NOT IN ('waktu_tunggu','tagihan','sikap_staf','lainnya')) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: complaint' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'manager' AND v_kind <> 'layanan' OR p_source = 'pharmacist' AND (a.role <> 'pharmacist' OR v_kind <> 'klinis') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not raise this complaint' USING ERRCODE = '42501';
  END IF;
  IF v_kind = 'klinis' AND NOT p ? 'triage' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: triage_required' USING ERRCODE = '22023';
  END IF;
  IF p_source = 'staff_flag' AND p_visit IS NOT NULL AND EXISTS (SELECT 1 FROM public.complaint_tasks t
       WHERE t.tenant_id = a.tenant_id AND t.visit_id = p_visit AND t.source = 'staff_flag' AND t.state <> 'resolved') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_flagged' USING ERRCODE = '55000';
  END IF;
  v_now := clock_timestamp();
  v_triage := p ->> 'triage';
  INSERT INTO public.complaint_tasks (tenant_id, branch_id, patient_id, visit_id, message_id, kind, source, triage, category, summary, due_at,
                                      flagged_by, flagged_as, created_at)
  VALUES (a.tenant_id, p_branch, p_patient, p_visit, p_message, v_kind, p_source, v_triage, p ->> 'category', btrim(p ->> 'summary'),
          public.complaint_due_at(a.tenant_id, p_branch, v_kind, v_triage, v_now), a.staff_id, a.role, v_now)
  RETURNING id INTO v_id;
  INSERT INTO public.complaint_events (tenant_id, branch_id, task_id, task_kind, kind, actor_id, actor_role) VALUES (a.tenant_id, p_branch, v_id, v_kind, 'flagged', a.staff_id, a.role);
  PERFORM public.audit_append('settings_change', 'complaint_task', v_id, 'success', 'complaint_flagged');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (p_branch, 'ComplaintFlagged', 'complaint_task', v_id,
          jsonb_strip_nulls(jsonb_build_object('task_id', v_id, 'branch_id', p_branch, 'patient_id', p_patient, 'visit_id', p_visit, 'message_id', p_message,
                                               'kind', v_kind, 'source', p_source, 'triage', v_triage, 'category', p ->> 'category')))
  RETURNING id INTO v_event;
  FOREACH r IN ARRAY CASE v_kind WHEN 'klinis' THEN ARRAY['doctor','nurse','pharmacist','facility_head'] ELSE ARRAY['manager','facility_head'] END LOOP
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
    VALUES (a.tenant_id, 'complaint_' || v_kind, r, p_branch, 'complaint_task', v_id, v_event, a.staff_id);
  END LOOP;
  RETURN v_id;
END
$$;--> statement-breakpoint

CREATE INDEX "messages_conversation_idx" ON "messages" USING btree ("tenant_id","conversation_id");--> statement-breakpoint

-- When staff closed the chat (Tandai Selesai): a contact that writes again later starts a new wait, not the old one.
ALTER TABLE "conversations" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
CREATE FUNCTION public.conversations_closed_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.state = 'closed' AND OLD.state <> 'closed' THEN
    NEW.closed_at := clock_timestamp();
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.conversations_closed_at() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER conversations_closed_at BEFORE UPDATE OF state ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.conversations_closed_at();--> statement-breakpoint
ALTER TABLE public.conversations ENABLE ALWAYS TRIGGER conversations_closed_at;--> statement-breakpoint

-- PLAN 4: unanswered chats first, the longest wait on top, then the others by last activity; the filter 'unanswered', its count ('unanswered')
-- and since when a chat waits. An open chat waits from the first inbound message after the last answer of a person: a staff reply that went out, or
-- an echo of the Business app. A template the worker sends (reminder, aftercare, promo: no author) and a failed or still queued reply answer
-- nothing, so conversations.last_outbound_at is not the measure. One statement, one snapshot: the count equals the rows. The old LIMIT 200 sat after
-- the aggregate and never cut anything; it is gone.
CREATE OR REPLACE FUNCTION public.inbox_list(p_filter text, p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role INTO a FROM public.tenant_actor_lock() x;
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
$$;--> statement-breakpoint

-- PLAN 23: nobody is asked to recall a patient who already has a booking ahead. As the dormant rule (0108), this is judged at every read, not once at
-- the treatment: the finish records the recall as before (0178), and the work lists leave it out while a booked or confirmed appointment lies ahead,
-- at any branch. A control visit next week, or a booking that is cancelled later, therefore never loses the recall of day 90. (followup_list: 0178 body
-- + that one condition.) Provisional rule, revisable by decision.
CREATE OR REPLACE FUNCTION public.followup_list(p_filter text, p_scope text, p_rule text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, x.branch_id INTO a FROM public.tenant_actor_lock() x;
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
$$;--> statement-breakpoint

-- The recall of a treatment ends when the same service is completed again: the open recalls of the earlier times are closed by the system (dismissed,
-- diganti, no staff; the pattern of package_expiry, 0108), so a patient who came back for it does not turn up as overdue. 0178 body + that update.
CREATE OR REPLACE FUNCTION public.treatment_executions_followup_recall() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_days integer;
  v_plan uuid;
  v_item uuid;
  v_patient uuid;
  v_now timestamptz := clock_timestamp();
  v_state text;
BEGIN
  IF OLD.state IS DISTINCT FROM 'finished' AND NEW.state = 'finished' AND NEW.outcome = 'completed' THEN
    BEGIN
      SELECT av.recall_after_days, pi.plan_id, pv.item_id INTO v_days, v_plan, v_item
        FROM public.plan_items pi
        JOIN public.catalog_versions pv ON pv.tenant_id = pi.tenant_id AND pv.id = pi.catalog_version_id
        LEFT JOIN public.catalog_versions av ON av.tenant_id = pv.tenant_id AND av.item_id = pv.item_id AND av.state = 'active'
       WHERE pi.tenant_id = NEW.tenant_id AND pi.id = NEW.plan_item_id;
      v_patient := public.patient_canonical(NEW.tenant_id, (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = NEW.tenant_id AND v.id = NEW.visit_id));
      UPDATE public.followups f SET state = 'dismissed', outcome = 'diganti', closed_at = v_now, updated_at = v_now
       WHERE f.tenant_id = NEW.tenant_id AND f.rule_code = 'recall' AND f.state = 'open' AND f.source_id <> NEW.id
         AND f.patient_id = ANY (public.patient_cluster(NEW.tenant_id, v_patient))
         AND EXISTS (SELECT 1 FROM public.treatment_executions e
                       JOIN public.plan_items ei ON ei.tenant_id = e.tenant_id AND ei.id = e.plan_item_id
                       JOIN public.catalog_versions ev ON ev.tenant_id = ei.tenant_id AND ev.id = ei.catalog_version_id
                      WHERE e.tenant_id = f.tenant_id AND e.id = f.source_id AND ev.item_id = v_item);
      IF v_days IS NOT NULL THEN
        PERFORM public.followup_create(NEW.tenant_id, NEW.branch_id, v_patient, 'recall', 'treatment_execution', NEW.id, 'recall', 'bc',
                                       public.followup_guiding_bc(NEW.tenant_id, v_patient, NULL, v_plan, NEW.branch_id, v_now),
                                       public.followup_branch_today(NEW.tenant_id, NEW.branch_id, NEW.finished_at) + v_days, v_now);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
      BEGIN
        INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, occurred_at, payload)
        VALUES (NEW.tenant_id, NEW.branch_id, 'RecallFollowUpFailed', 'treatment_execution', NEW.id, v_now,
                jsonb_build_object('execution_id', NEW.id, 'plan_item_id', NEW.plan_item_id, 'error', 'sqlstate_' || lower(v_state)));
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'recall follow-up failed for execution % (sqlstate %), and its failure event too', NEW.id, v_state;
      END;
    END;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- PLAN 21 (PR-76: name, phone, MRN and invoice number; DEC-060 left the invoice number for later): the patient of one tagihan, by its full
-- number. The same 13 roles, count and thresholds as patient_search (0067): the row in patient_search_log holds no text, over 200 an hour
-- alerts the facility head once an hour, over 30 a minute answers ERR_RATE_LIMITED as a value so the count commits. A tagihan is found only at a
-- branch the caller may see (patient_search_visit_visible, the live branch role). No line items; the total only for the roles that already read
-- the tagihan in Kasir (kasir_reader 0087, the auditor excluded as in patient_search).
CREATE FUNCTION public.patient_search_invoice(p_number text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  q text := upper(btrim(coalesce(p_number, '')));
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','facility_head','records_officer','fo_cashier','central_cs','bc','doctor','nurse','therapist','pharmacist','finance']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not search patients' USING ERRCODE = '42501';
  END IF;
  IF length(q) NOT BETWEEN 5 AND 40 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: search' USING ERRCODE = '22023';
  END IF;
  v_now := clock_timestamp();
  INSERT INTO public.patient_search_log (tenant_id, staff_id, role, branch_id, searched_at) VALUES (a.tenant_id, a.staff_id, a.role, a.branch_id, v_now);
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 hour') > 200
     AND NOT EXISTS (SELECT 1 FROM public.notifications n WHERE n.tenant_id = a.tenant_id AND n.type = 'patient_search_abuse' AND n.subject_kind = 'staff'
                       AND n.subject_id = a.staff_id AND n.created_at > v_now - interval '1 hour') THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, created_at)
    VALUES (a.tenant_id, 'patient_search_abuse', 'facility_head', a.branch_id, 'staff', a.staff_id, v_now);
  END IF;
  IF (SELECT count(*) FROM public.patient_search_log l WHERE l.tenant_id = a.tenant_id AND l.staff_id = a.staff_id AND l.searched_at > v_now - interval '1 minute') > 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ERR_RATE_LIMITED');
  END IF;
  RETURN jsonb_build_object('ok', true, 'rows', coalesce((
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
             'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
             'registered_branch', rb.name, 'invoice', i.number,
             'invoice_total', CASE WHEN a.role IN ('owner','manager','fo_cashier','finance') THEN
                                (SELECT coalesce(sum(l.line_total), 0) FROM public.invoice_lines l WHERE l.tenant_id = i.tenant_id AND l.invoice_id = i.id) END)))
      FROM public.invoices i
      JOIN public.patients p ON p.tenant_id = i.tenant_id AND p.id = public.patient_canonical(i.tenant_id, i.patient_id)
      JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE i.tenant_id = a.tenant_id AND i.number = q AND public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, i.branch_id)), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.patient_search_invoice(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.patient_search_invoice(text) TO clinic_app;--> statement-breakpoint
UPDATE public.scope_map SET writer_service = 'patient_search, patient_search_invoice (src/modules/patients/search)' WHERE table_name = 'public.patient_search_log';
