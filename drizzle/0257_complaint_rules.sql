-- 0257_complaint_rules: b-clinic-5
-- P21 (rulebook 113 to 115, owner question 24): who may lower and close a clinical complaint, a complaint at any branch, the owner reads service
-- complaints. New columns: complaint_tasks.received_branch_id (the branch that took the report, when another branch gave the treatment) and was_red (ever
-- MERAH), complaint_events.triage (the level an event set). Replaced from their last bodies: complaint_guard, complaint_json, complaint_flag (0106),
-- complaint_flag_do (0202), complaint_due_at, complaint_escalate_due, complaint_handled, complaint_logged, complaint_triage, complaint_resolve,
-- complaint_reader, complaint_list, complaint_get (0074). Expand only. was_red is filled once from the levels already recorded.
ALTER TABLE public.complaint_tasks ADD COLUMN "received_branch_id" uuid;--> statement-breakpoint
ALTER TABLE public.complaint_tasks ADD COLUMN "was_red" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE public.complaint_events ADD COLUMN "triage" text;--> statement-breakpoint
ALTER TABLE public.complaint_tasks ADD CONSTRAINT "complaint_tasks_received_branch_fk" FOREIGN KEY ("tenant_id","received_branch_id") REFERENCES public.branches("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.complaint_tasks ADD CONSTRAINT "complaint_tasks_received_check" CHECK ("received_branch_id" is null or "received_branch_id" <> "branch_id");--> statement-breakpoint
CREATE INDEX "complaint_tasks_received_idx" ON public.complaint_tasks USING btree ("tenant_id","received_branch_id") WHERE "received_branch_id" is not null;--> statement-breakpoint
ALTER TABLE public.complaint_events DROP CONSTRAINT "complaint_events_check";--> statement-breakpoint
ALTER TABLE public.complaint_events ADD CONSTRAINT "complaint_events_check" CHECK ("complaint_events"."kind" in ('flagged','taken','triaged','note','resolved','reopened','escalated') and "complaint_events"."task_kind" in ('klinis','layanan')
      and ("complaint_events"."kind" = 'triaged' or (("complaint_events"."kind" in ('note','resolved','reopened')) = ("complaint_events"."note" is not null))) and ("complaint_events"."note" is null or length(btrim("complaint_events"."note")) between 3 and 1000)
      and (("complaint_events"."kind" = 'escalated') = ("complaint_events"."actor_id" is null)) and num_nonnulls("complaint_events"."actor_id", "complaint_events"."actor_role") in (0, 2)
      and ("complaint_events"."triage" is null or "complaint_events"."triage" in ('merah','kuning','hijau') and "complaint_events"."task_kind" = 'klinis' and "complaint_events"."kind" in ('flagged','triaged')));--> statement-breakpoint
-- A complaint heard in a follow-up call says so.
ALTER TABLE public.complaint_tasks DROP CONSTRAINT "complaint_tasks_source_check";--> statement-breakpoint
ALTER TABLE public.complaint_tasks ADD CONSTRAINT "complaint_tasks_source_check" CHECK ("complaint_tasks"."source" in ('visit_note','staff_flag','pharmacist','message','followup_call') and ("complaint_tasks"."source" not in ('visit_note','followup_call') or "complaint_tasks"."visit_id" is not null)
      and ("complaint_tasks"."source" <> 'pharmacist' or ("complaint_tasks"."kind" = 'klinis' and "complaint_tasks"."flagged_as" = 'pharmacist'))
      and "complaint_tasks"."flagged_as" in ('fo_cashier','central_cs','bc','doctor','nurse','pharmacist','facility_head','manager') and ("complaint_tasks"."flagged_as" <> 'manager' or "complaint_tasks"."kind" = 'layanan'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  n jsonb := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  frozen constant text[] := ARRAY['id','tenant_id','branch_id','patient_id','visit_id','message_id','kind','source','summary','category','flagged_by','flagged_as','created_at','received_branch_id'];
  k text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || (coalesce(n, o) ->> 'tenant_id'), 0));
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'complaints are never deleted' USING ERRCODE = '42501';
  END IF;
  IF TG_TABLE_NAME = 'complaint_events' THEN
    IF TG_OP = 'UPDATE' THEN
      RAISE EXCEPTION 'complaint history never changes' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  -- Ever MERAH stays known (0074 kept the current level only): it decides who may close the complaint.
  NEW.was_red := coalesce(NEW.triage = 'merah', false) OR (TG_OP = 'UPDATE' AND ((o ->> 'was_red')::boolean OR NEW.was_red));
  IF TG_OP = 'INSERT' THEN
    IF n ->> 'state' <> 'open' OR n ->> 'assigned_to' IS NOT NULL OR n ->> 'resolved_at' IS NOT NULL OR n ->> 'escalated_at' IS NOT NULL THEN
      RAISE EXCEPTION 'a complaint opens open' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  FOREACH k IN ARRAY frozen LOOP
    IF n -> k IS DISTINCT FROM o -> k THEN
      RAISE EXCEPTION 'a complaint keeps its patient, kind and summary' USING ERRCODE = '42501';
    END IF;
  END LOOP;
  IF o ->> 'escalated_at' IS NOT NULL AND n -> 'escalated_at' IS DISTINCT FROM o -> 'escalated_at' THEN
    RAISE EXCEPTION 'an escalation is set once' USING ERRCODE = '42501';
  END IF;
  IF o ->> 'state' = 'resolved' AND n ->> 'state' <> 'in_progress' THEN
    RAISE EXCEPTION 'a resolved complaint only reopens' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
-- The guard lets a resolved complaint only reopen, so it stands aside for this one column (tests/db/complaint-rules-drift.test.ts).
ALTER TABLE public.complaint_tasks DISABLE TRIGGER complaint_tasks_guard;--> statement-breakpoint
UPDATE public.complaint_tasks t SET was_red = true
 WHERE t.kind = 'klinis' AND (t.triage = 'merah' OR t.id IN (SELECT e.aggregate_id FROM public.domain_events e
         WHERE e.type IN ('ComplaintFlagged','ComplaintTriaged') AND e.aggregate_kind = 'complaint_task' AND e.payload ->> 'triage' = 'merah'));--> statement-breakpoint
ALTER TABLE public.complaint_tasks ENABLE ALWAYS TRIGGER complaint_tasks_guard;--> statement-breakpoint

-- SET-31: MERAH may be set shorter than 15 minutes, never longer (rulebook 114). A longer value saved before counts as 15.
UPDATE public.setting_defs SET spec = jsonb_set(spec, '{f,0,s,max}', '15'::jsonb) WHERE key = 'SET-31' AND spec #>> '{f,0,k}' = 'merah';--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_due_at(p_tenant uuid, p_branch uuid, p_kind text, p_triage text, p_from timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tz text;
  v_set jsonb;
  v_left bigint;
  v_day date;
  v_s timestamptz;
  v_e timestamptz;
  r record;
  c record;
BEGIN
  SELECT timezone INTO v_tz FROM public.branches WHERE tenant_id = p_tenant AND id = p_branch;
  IF p_kind = 'klinis' THEN
    v_set := public.setting_value_at('SET-31', p_branch, p_from);
    IF p_triage IN ('merah','kuning') THEN
      RETURN p_from + make_interval(mins => CASE p_triage WHEN 'merah' THEN least(15, (v_set ->> p_triage)::integer) ELSE (v_set ->> p_triage)::integer END);
    END IF;
    v_left := (v_set ->> 'hijau')::bigint * 3600;
  ELSE
    v_left := (public.setting_value_at('SET-31.layanan', p_branch, p_from) #>> '{}')::bigint * 3600;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch) THEN
    RETURN p_from + make_interval(secs => v_left);
  END IF;
  v_day := (p_from AT TIME ZONE v_tz)::date;
  FOR i IN 0..59 LOOP
    IF NOT EXISTS (SELECT 1 FROM public.branch_closures x WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.closed_on = v_day AND x.from_time IS NULL) THEN
      FOR r IN SELECT h.opens, h.closes FROM public.branch_hours h
                WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch AND h.weekday = extract(dow FROM v_day) ORDER BY h.opens LOOP
        v_s := greatest(public.roster_instant(v_day, r.opens, v_tz), p_from);
        v_e := public.roster_instant(v_day, r.closes, v_tz);
        CONTINUE WHEN v_e <= v_s;
        -- Partial closures of the day cut the interval: count the open pieces in time order.
        FOR c IN SELECT public.roster_instant(v_day, x.from_time, v_tz) AS f, public.roster_instant(v_day, x.until_time, v_tz) AS u
                   FROM public.branch_closures x
                  WHERE x.tenant_id = p_tenant AND x.branch_id = p_branch AND x.closed_on = v_day AND x.from_time IS NOT NULL
                  ORDER BY x.from_time LOOP
          CONTINUE WHEN c.u <= v_s OR c.f >= v_e;
          IF c.f > v_s THEN
            IF extract(epoch FROM c.f - v_s) >= v_left THEN
              RETURN v_s + make_interval(secs => v_left);
            END IF;
            v_left := v_left - extract(epoch FROM c.f - v_s)::bigint;
          END IF;
          v_s := greatest(v_s, c.u);
        END LOOP;
        IF v_e > v_s THEN
          IF extract(epoch FROM v_e - v_s) >= v_left THEN
            RETURN v_s + make_interval(secs => v_left);
          END IF;
          v_left := v_left - extract(epoch FROM v_e - v_s)::bigint;
        END IF;
      END LOOP;
    END IF;
    v_day := v_day + 1;
  END LOOP;
  -- The walk ran out (60 local days): the rest as wall-clock time from the end of the window.
  RETURN public.roster_instant(v_day, time '00:00', v_tz) + make_interval(secs => v_left);
END
$$;--> statement-breakpoint

-- Whose clock runs: the branch that gave the treatment; when that branch is closed at the report, the branch that took it. A branch without hours counts as open.
CREATE FUNCTION public.complaint_clock_branch(p_tenant uuid, p_branch uuid, p_received uuid, p_at timestamptz) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_received IS NOT NULL AND EXISTS (SELECT 1 FROM public.branch_hours h WHERE h.tenant_id = p_tenant AND h.branch_id = p_branch)
                   AND NOT public.branch_is_open(p_branch, p_at) THEN p_received ELSE p_branch END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_clock_branch(uuid, uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- Who reads the content of one complaint: its handlers at the branch of the treatment or the one that took the report; the owner the service complaints of
-- every branch (owner question 24), to read only.
CREATE FUNCTION public.complaint_sees(p_role text, t public.complaint_tasks) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(CASE WHEN p_role = 'owner' THEN t.kind = 'layanan'
    ELSE public.complaint_readable(t.tenant_id, t.branch_id, t.kind) OR t.received_branch_id IS NOT NULL AND public.complaint_readable(t.tenant_id, t.received_branch_id, t.kind) END, false)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_sees(text, public.complaint_tasks) FROM PUBLIC;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_escalate_due(p_tenant uuid, p_branch uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.complaint_tasks;
  v_event uuid;
BEGIN
  FOR t IN SELECT * FROM public.complaint_tasks x
            WHERE x.tenant_id = p_tenant AND (p_branch IS NULL AND public.app_branch_allowed(x.branch_id) OR x.branch_id = p_branch OR x.received_branch_id = p_branch)
              AND x.state <> 'resolved' AND x.escalated_at IS NULL AND x.due_at < clock_timestamp()
            ORDER BY x.id FOR UPDATE LOOP
    UPDATE public.complaint_tasks SET escalated_at = clock_timestamp() WHERE tenant_id = t.tenant_id AND id = t.id;
    INSERT INTO public.complaint_events (tenant_id, branch_id, task_id, task_kind, kind) VALUES (t.tenant_id, t.branch_id, t.id, t.kind, 'escalated');
    INSERT INTO public.domain_events (tenant_id, branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (t.tenant_id, t.branch_id, 'ComplaintEscalated', 'complaint_task', t.id, jsonb_build_object('task_id', t.id, 'branch_id', t.branch_id, 'kind', t.kind))
    RETURNING id INTO v_event;
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id)
    VALUES (t.tenant_id, 'complaint_overdue', CASE t.kind WHEN 'klinis' THEN 'facility_head' ELSE 'owner' END, t.branch_id, 'complaint_task', t.id, v_event);
  END LOOP;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_json(t public.complaint_tasks, p_content boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', t.id, 'branch_id', t.branch_id, 'branch_name', b.name, 'received_branch_id', t.received_branch_id,
           'received_branch_name', (SELECT r.name FROM public.branches r WHERE r.tenant_id = t.tenant_id AND r.id = t.received_branch_id), 'was_red', t.was_red, 'patient_id', t.patient_id,
           'patient_name', pt.full_name, 'patient_mrn', pt.mrn, 'visit_id', t.visit_id, 'message_id', t.message_id, 'kind', t.kind, 'source', t.source,
           'triage', t.triage, 'category', t.category, 'state', t.state, 'due_at', t.due_at,
           'overdue', t.state <> 'resolved' AND clock_timestamp() > t.due_at, 'assigned_to', t.assigned_to,
           'assigned_to_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.assigned_to),
           'flagged_by', t.flagged_by, 'flagged_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.flagged_by),
           'flagged_as', t.flagged_as, 'created_at', t.created_at, 'resolved_at', t.resolved_at, 'escalated_at', t.escalated_at, 'content', p_content)
    || CASE WHEN p_content THEN jsonb_build_object('summary', t.summary, 'resolution_outcome', t.resolution_outcome, 'resolution_note', t.resolution_note,
                                                   'resolved_by_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = t.tenant_id AND s.id = t.resolved_by))
            ELSE '{}'::jsonb END
    FROM public.branches b, public.patients pt
   WHERE b.tenant_id = t.tenant_id AND b.id = t.branch_id AND pt.tenant_id = t.tenant_id AND pt.id = public.patient_canonical(t.tenant_id, t.patient_id)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_flag_do(a record, p_patient uuid, p_branch uuid, p_visit uuid, p_message uuid, p_source text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_kind text := p ->> 'kind';
  v_triage text;
  v_id uuid;
  v_now timestamptz;
  v_event uuid;
  r text;
  v_received uuid := (p ->> 'received_branch_id')::uuid;
  v_at uuid;
BEGIN
  p := p - 'received_branch_id';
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
  INSERT INTO public.complaint_tasks (tenant_id, branch_id, received_branch_id, patient_id, visit_id, message_id, kind, source, triage, category, summary, due_at,
                                      flagged_by, flagged_as, created_at)
  VALUES (a.tenant_id, p_branch, v_received, p_patient, p_visit, p_message, v_kind, p_source, v_triage, p ->> 'category', btrim(p ->> 'summary'),
          public.complaint_due_at(a.tenant_id, public.complaint_clock_branch(a.tenant_id, p_branch, v_received, v_now), v_kind, v_triage, v_now), a.staff_id, a.role, v_now)
  RETURNING id INTO v_id;
  INSERT INTO public.complaint_events (tenant_id, branch_id, task_id, task_kind, kind, actor_id, actor_role, triage) VALUES (a.tenant_id, p_branch, v_id, v_kind, 'flagged', a.staff_id, a.role, v_triage);
  PERFORM public.audit_append('settings_change', 'complaint_task', v_id, 'success', 'complaint_flagged');
  INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
  VALUES (p_branch, 'ComplaintFlagged', 'complaint_task', v_id,
          jsonb_strip_nulls(jsonb_build_object('task_id', v_id, 'branch_id', p_branch, 'received_branch_id', v_received, 'patient_id', p_patient, 'visit_id', p_visit, 'message_id', p_message,
                                               'kind', v_kind, 'source', p_source, 'triage', v_triage, 'category', p ->> 'category')))
  RETURNING id INTO v_event;
  FOREACH r IN ARRAY CASE v_kind WHEN 'klinis' THEN ARRAY['doctor','nurse','pharmacist','facility_head'] ELSE ARRAY['manager','facility_head'] END LOOP
    -- The branch that gave the treatment and the one where the patient is now.
    FOREACH v_at IN ARRAY array_remove(ARRAY[p_branch, v_received], NULL) LOOP
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, source_event_id, raised_by)
      VALUES (a.tenant_id, 'complaint_' || v_kind, r, v_at, 'complaint_task', v_id, v_event, a.staff_id);
    END LOOP;
  END LOOP;
  RETURN v_id;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_flag(p_patient uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  v public.visits;
  v_canon uuid;
  v_branch uuid;
  v_kind text := p ->> 'kind';
  v_received uuid;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'kind' - 'source' - 'summary' - 'triage' - 'category' - 'visit_id' - 'branch_id' <> '{}'::jsonb
     OR coalesce(v_kind, '') NOT IN ('klinis','layanan') OR coalesce(p ->> 'source', '') NOT IN ('visit_note','staff_flag','pharmacist','message')
     OR jsonb_typeof(p -> 'summary') IS DISTINCT FROM 'string' OR length(btrim(p ->> 'summary')) NOT BETWEEN 3 AND 1000
     OR v_kind = 'klinis' AND (p ? 'category' OR p ? 'triage' AND coalesce(p ->> 'triage', '') NOT IN ('merah','kuning','hijau'))
     OR v_kind = 'layanan' AND (p ? 'triage' OR coalesce(p ->> 'category', '') NOT IN ('waktu_tunggu','tagihan','sikap_staf','lainnya'))
     OR p ? 'visit_id' AND coalesce(p ->> 'visit_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p ? 'branch_id' AND coalesce(p ->> 'branch_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR p ->> 'source' = 'visit_note' AND NOT p ? 'visit_id' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: complaint' USING ERRCODE = '22023';
  END IF;
  -- a message flag goes through complaint_flag_from_message (T-091), which checks the message, its conversation and the inbox roles
  IF p ->> 'source' = 'message' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: message_source_not_ready' USING ERRCODE = '22023';
  END IF;
  IF a.role = 'manager' AND v_kind <> 'layanan' OR p ->> 'source' = 'pharmacist' AND (a.role <> 'pharmacist' OR v_kind <> 'klinis') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not raise this complaint' USING ERRCODE = '42501';
  END IF;
  v_canon := public.patient_canonical(a.tenant_id, p_patient);
  IF NOT EXISTS (SELECT 1 FROM public.patients WHERE tenant_id = a.tenant_id AND id = v_canon) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF p ? 'visit_id' THEN
    SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = (p ->> 'visit_id')::uuid;
    -- 0257 (rulebook 115): a report may name a visit of another branch of the clinic. The complaint is that branch's; the branch where the patient is now
    -- (the active one, else the one named) handles it with them. A visit note is written at the visit, so it stays at its own branch.
    v_received := coalesce(a.branch_id, (p ->> 'branch_id')::uuid);
    IF NOT FOUND OR NOT v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_canon))
       OR p ->> 'source' = 'visit_note' AND (NOT public.app_branch_allowed(v.branch_id) OR v.branch_id IS DISTINCT FROM coalesce(v_received, v.branch_id)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_received IS NOT NULL AND (p ? 'branch_id' AND v_received <> (p ->> 'branch_id')::uuid OR NOT public.app_branch_allowed(v_received)
         OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_received)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
    v_branch := v.branch_id;
    v_received := NULLIF(v_received, v.branch_id);
  ELSE
    IF a.branch_id IS NOT NULL AND p ? 'branch_id' AND a.branch_id <> (p ->> 'branch_id')::uuid THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: complaint for another branch' USING ERRCODE = '42501';
    END IF;
    v_branch := coalesce(a.branch_id, (p ->> 'branch_id')::uuid);
    IF v_branch IS NULL OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch) OR NOT public.app_branch_allowed(v_branch) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN public.complaint_flag_do(a, v_canon, v_branch, v.id, NULL, p ->> 'source',
    p - 'source' - 'visit_id' - 'branch_id' || CASE WHEN v_received IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('received_branch_id', v_received) END);
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_handled(a record, p_task uuid) RETURNS public.complaint_tasks
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  t public.complaint_tasks;
BEGIN
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task FOR UPDATE;
  -- The active branch only (impl review P2-1): a handler of several branches acts on the one bound now.
  -- 0257: or the branch that took the report.
  IF NOT FOUND OR a.branch_id IS NULL OR a.branch_id <> t.branch_id AND a.branch_id IS DISTINCT FROM t.received_branch_id OR NOT public.complaint_readable(t.tenant_id, a.branch_id, t.kind) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN t;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_logged(a record, t public.complaint_tasks, p_kind text, p_note text, p_event text, p_extra jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO public.complaint_events (tenant_id, branch_id, task_id, task_kind, kind, actor_id, actor_role, note, triage)
  VALUES (t.tenant_id, t.branch_id, t.id, t.kind, p_kind, a.staff_id, a.role, p_note, CASE WHEN p_kind = 'triaged' THEN p_extra ->> 'triage' END);
  PERFORM public.audit_append('settings_change', 'complaint_task', t.id, 'success', 'complaint_' || p_kind);
  IF p_event IS NOT NULL THEN
    INSERT INTO public.domain_events (branch_id, type, aggregate_kind, aggregate_id, payload)
    VALUES (t.branch_id, p_event, 'complaint_task', t.id, jsonb_strip_nulls(jsonb_build_object('task_id', t.id, 'branch_id', t.branch_id, 'kind', t.kind) || p_extra));
  END IF;
END
$$;--> statement-breakpoint

-- Ubah Triase (rulebook 114): everyone who may report raises the level (the handlers, and who reported it); only a doctor or the responsible doctor lowers it, with
-- a note. A complaint raised to MERAH calls the doctors again.
CREATE FUNCTION public.complaint_triage(p_task uuid, p_triage text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  t public.complaint_tasks;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_levels constant text[] := ARRAY['hijau','kuning','merah'];
  r text;
  v_at uuid;
BEGIN
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task AND x.flagged_by = a.staff_id AND a.role <> 'manager'
     AND (a.branch_id IS NULL OR a.branch_id IN (x.branch_id, x.received_branch_id)) FOR UPDATE;
  IF NOT FOUND THEN
    t := public.complaint_handled(a, p_task);
  END IF;
  IF t.kind <> 'klinis' OR coalesce(p_triage, '') <> ALL (v_levels) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: triage' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: note' USING ERRCODE = '22023';
  END IF;
  IF t.state = 'resolved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: resolved' USING ERRCODE = '55000';
  END IF;
  IF t.triage = p_triage THEN
    RETURN;
  END IF;
  IF array_position(v_levels, p_triage) < array_position(v_levels, t.triage) THEN
    IF a.role NOT IN ('doctor','facility_head') THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: only_doctor_lowers' USING ERRCODE = '42501';
    END IF;
    IF v_note IS NULL THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: lower_note' USING ERRCODE = '22023';
    END IF;
  END IF;
  UPDATE public.complaint_tasks SET triage = p_triage,
         due_at = public.complaint_due_at(t.tenant_id, public.complaint_clock_branch(t.tenant_id, t.branch_id, t.received_branch_id, t.created_at), 'klinis', p_triage, t.created_at)
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.complaint_logged(a, t, 'triaged', v_note, 'ComplaintTriaged', jsonb_build_object('triage', p_triage));
  IF p_triage = 'merah' THEN
    FOREACH r IN ARRAY ARRAY['doctor','facility_head'] LOOP
      FOREACH v_at IN ARRAY array_remove(ARRAY[t.branch_id, t.received_branch_id], NULL) LOOP
        INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
        VALUES (t.tenant_id, 'complaint_klinis', r, v_at, 'complaint_task', t.id, a.staff_id);
      END LOOP;
    END LOOP;
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_triage(uuid, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_triage(uuid, text, text) TO clinic_app;--> statement-breakpoint
-- The call of a program before 0257 keeps working and obeys the same rule.
CREATE OR REPLACE FUNCTION public.complaint_triage(p_task uuid, p_triage text) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.complaint_triage(p_task, p_triage, NULL::text)
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_resolve(p_task uuid, p_outcome text, p_note text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  t public.complaint_tasks := public.complaint_handled(a, p_task);
BEGIN
  IF coalesce(p_outcome, '') NOT IN ('kontrol_gratis','edukasi','resep_tambahan','rujuk','penjelasan','jadwal_ulang','eskalasi_tagihan','pembinaan_staf','lainnya')
     OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: resolution' USING ERRCODE = '22023';
  END IF;
  IF t.state = 'resolved' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: resolved' USING ERRCODE = '55000';
  END IF;
  -- Rulebook 114: a complaint that was ever MERAH is closed by a doctor; KUNING by others only after a doctor wrote about it since it was (re)opened.
  IF t.kind = 'klinis' AND a.role NOT IN ('doctor','facility_head') THEN
    IF t.was_red THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_closes_red' USING ERRCODE = '42501';
    END IF;
    IF t.triage = 'kuning' AND NOT EXISTS (SELECT 1 FROM public.complaint_events e
         WHERE e.tenant_id = t.tenant_id AND e.task_id = t.id AND e.actor_role IN ('doctor','facility_head') AND e.kind IN ('flagged','note','triaged','reopened')
           AND e.created_at >= coalesce((SELECT max(o.created_at) FROM public.complaint_events o WHERE o.tenant_id = t.tenant_id AND o.task_id = t.id AND o.kind = 'reopened'), '-infinity')) THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: doctor_looks_first' USING ERRCODE = '42501';
    END IF;
  END IF;
  UPDATE public.complaint_tasks SET state = 'resolved', assigned_to = coalesce(t.assigned_to, a.staff_id), assigned_as = coalesce(t.assigned_as, a.role),
         resolved_at = clock_timestamp(), resolved_by = a.staff_id, resolved_as = a.role, resolution_outcome = p_outcome, resolution_note = btrim(p_note)
   WHERE tenant_id = t.tenant_id AND id = t.id;
  PERFORM public.complaint_logged(a, t, 'resolved', btrim(p_note), 'ComplaintResolved', jsonb_build_object('outcome', p_outcome));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_reader(OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT a.tenant_id, a.staff_id, a.role, a.branch_id INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() a;
  IF role NOT IN ('fo_cashier','central_cs','bc','doctor','nurse','pharmacist','facility_head','manager','owner') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Keluhan' USING ERRCODE = '42501';
  END IF;
  IF NOT public.tenant_capability('clinical_read') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: the tenant cannot read clinical data now' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_list(p_branch uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_reader();
  v_branch uuid;
BEGIN
  IF p_kind IS NOT NULL AND p_kind NOT IN ('klinis','layanan') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: kind' USING ERRCODE = '22023';
  END IF;
  v_branch := coalesce(a.branch_id, p_branch);
  -- A named branch must be the tenant's (impl review P2-2: a Level 2 session allows every id).
  IF v_branch IS NOT NULL AND (NOT public.app_branch_allowed(v_branch)
     OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.tenant_id = a.tenant_id AND b.id = v_branch)
     OR a.branch_id IS NOT NULL AND p_branch IS NOT NULL AND p_branch <> a.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: branch not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.tenant_capability('existing_appointment') THEN
    PERFORM public.complaint_escalate_due(a.tenant_id, v_branch);
  END IF;
  RETURN jsonb_build_object('role', a.role, 'tasks', coalesce((
    SELECT jsonb_agg(public.complaint_json(t, public.complaint_sees(a.role, t))
                     ORDER BY t.state = 'resolved', CASE WHEN t.state = 'resolved' THEN NULL ELSE t.due_at END, t.resolved_at DESC, t.id)
      FROM public.complaint_tasks t
     WHERE t.tenant_id = a.tenant_id AND (v_branch IS NULL AND public.app_branch_allowed(t.branch_id) OR t.branch_id = v_branch OR t.received_branch_id = v_branch)
       AND (p_kind IS NULL OR t.kind = p_kind)
       AND (public.complaint_sees(a.role, t) OR t.flagged_by = a.staff_id AND a.role <> 'owner')
       AND (t.state <> 'resolved' OR t.resolved_at > clock_timestamp() - interval '30 days')), '[]'::jsonb));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.complaint_get(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_reader();
  t public.complaint_tasks;
  v_content boolean;
BEGIN
  SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task;
  v_content := FOUND AND public.complaint_sees(a.role, t);
  IF NOT FOUND OR NOT (public.app_branch_allowed(t.branch_id) OR t.received_branch_id IS NOT NULL AND public.app_branch_allowed(t.received_branch_id))
     OR a.branch_id IS NOT NULL AND t.branch_id <> a.branch_id AND t.received_branch_id IS DISTINCT FROM a.branch_id
     OR NOT v_content AND (t.flagged_by <> a.staff_id OR a.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: complaint not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.tenant_capability('existing_appointment') THEN
    PERFORM public.complaint_escalate_due(a.tenant_id, t.branch_id);
    SELECT * INTO t FROM public.complaint_tasks x WHERE x.tenant_id = a.tenant_id AND x.id = p_task;
  END IF;
  IF v_content AND t.kind = 'klinis' THEN
    PERFORM public.audit_append('clinical_read', 'complaint_task', t.id, 'success');
  END IF;
  RETURN public.complaint_json(t, v_content) || jsonb_build_object(
    'handler', v_content AND a.role <> 'owner', 'events', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'actor_id', e.actor_id, 'actor_role', e.actor_role,
               'actor_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = e.tenant_id AND s.id = e.actor_id), 'created_at', e.created_at, 'triage', e.triage)
               || CASE WHEN v_content THEN jsonb_build_object('note', e.note) ELSE '{}'::jsonb END ORDER BY e.created_at, e.id)
        FROM public.complaint_events e WHERE e.tenant_id = t.tenant_id AND e.task_id = t.id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- The earlier visits of one patient at any branch, for who reports a complaint (rulebook 115): date, branch and doctor, nothing of the visit's content.
CREATE FUNCTION public.complaint_visits(p_patient uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.complaint_actor();
  v_canon uuid := public.patient_canonical(a.tenant_id, p_patient);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.tenant_id = a.tenant_id AND p.id = v_canon) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: patient not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('visit_id', x.id, 'on', x.day, 'branch_id', x.branch_id, 'branch_name', x.name, 'doctor_name', x.doctor) ORDER BY x.checked_in_at DESC, x.id)
    FROM (SELECT v.id, v.checked_in_at, (v.checked_in_at AT TIME ZONE b.timezone)::date AS day, b.id AS branch_id, b.name,
                 (SELECT s.display_name FROM public.examinations e JOIN public.staff s ON s.tenant_id = e.tenant_id AND s.id = e.author_id
                   WHERE e.tenant_id = v.tenant_id AND e.visit_id = v.id) AS doctor
            FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
           WHERE v.tenant_id = a.tenant_id AND v.patient_id = ANY (public.patient_cluster(a.tenant_id, v_canon))
           ORDER BY v.checked_in_at DESC, v.id LIMIT 50) x), '[]'::jsonb); -- lazy: the newest 50; older visits are reported without a visit
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.complaint_visits(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.complaint_visits(uuid) TO clinic_app;
