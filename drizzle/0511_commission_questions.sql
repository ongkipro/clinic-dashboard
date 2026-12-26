-- 0511_commission_questions: wmoney
-- MF-4. Komisi Saya: every treatment a person did in a month stands in one of two lists, counted or not counted yet with the reason, never with a patient. Tanyakan: a question
-- on a line, a waiting treatment or one that is missing; finance, the owner or the manager of the branch answers once, both see it. A question changes no money and holds
-- nobody's payment; a wrong performer is still corrected through Koreksi Pelaksana.
CREATE TABLE public.commission_questions (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  branch_id uuid,
  staff_id uuid NOT NULL,
  period_key text NOT NULL,
  execution_id uuid,
  entitlement_id uuid,
  body text NOT NULL,
  state text DEFAULT 'open' NOT NULL,
  answer text,
  answered_by uuid,
  answered_as text,
  answered_at timestamptz,
  command_key text NOT NULL,
  asked_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT commission_questions_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT commission_questions_command_key UNIQUE (tenant_id, command_key),
  CONSTRAINT commission_questions_check CHECK (length(btrim(body)) BETWEEN 3 AND 500 AND period_key ~ '^\d{4}-(0[1-9]|1[0-2])$' AND state IN ('open','answered')
    AND (state = 'answered') = (answer IS NOT NULL) AND (answer IS NULL) = (answered_by IS NULL) AND (answer IS NULL) = (answered_at IS NULL) AND (answer IS NULL) = (answered_as IS NULL)
    AND (answer IS NULL OR length(btrim(answer)) BETWEEN 3 AND 500) AND (answered_as IS NULL OR answered_as IN ('owner','finance','manager')) AND answered_by IS DISTINCT FROM staff_id
    AND (execution_id IS NULL OR entitlement_id IS NULL) AND command_key ~ '^[A-Za-z0-9_.:-]{8,128}$')
);--> statement-breakpoint
ALTER TABLE public.commission_questions ADD CONSTRAINT commission_questions_tenant_id_tenants_id_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.commission_questions ADD CONSTRAINT commission_questions_branch_fk FOREIGN KEY (tenant_id, branch_id) REFERENCES public.branches(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.commission_questions ADD CONSTRAINT commission_questions_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.commission_questions ADD CONSTRAINT commission_questions_answered_by_fk FOREIGN KEY (tenant_id, answered_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.commission_questions ADD CONSTRAINT commission_questions_execution_fk FOREIGN KEY (tenant_id, execution_id) REFERENCES public.treatment_executions(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.commission_questions ADD CONSTRAINT commission_questions_entitlement_fk FOREIGN KEY (tenant_id, entitlement_id) REFERENCES public.commission_entitlements(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE INDEX commission_questions_staff_idx ON public.commission_questions USING btree (tenant_id, staff_id, period_key);--> statement-breakpoint
CREATE INDEX commission_questions_open_idx ON public.commission_questions USING btree (tenant_id, state, asked_at);--> statement-breakpoint
CREATE UNIQUE INDEX commission_questions_one_open_execution ON public.commission_questions USING btree (tenant_id, staff_id, execution_id) WHERE state = 'open' AND execution_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX commission_questions_one_open_line ON public.commission_questions USING btree (tenant_id, staff_id, entitlement_id) WHERE state = 'open' AND entitlement_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE public.commission_questions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE FUNCTION public.commission_question_readable(p_tenant uuid, p_staff uuid, p_branch uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(public.commission_readable(p_tenant, p_staff)
    OR public.stock_member_now(p_tenant) AND public.app_role_in(ARRAY['manager']) AND p_branch = NULLIF(current_setting('app.active_branch_id', true), '')::uuid, false)
$$;--> statement-breakpoint
CREATE POLICY commission_questions_read ON public.commission_questions FOR SELECT TO clinic_app USING (tenant_id = public.app_tenant_id() AND public.commission_question_readable(tenant_id, staff_id, branch_id));--> statement-breakpoint
GRANT SELECT ON public.commission_questions TO clinic_app;--> statement-breakpoint
CREATE POLICY commission_questions_operator_read ON public.commission_questions FOR SELECT TO clinic_operator USING (tenant_id = public.app_tenant_id() AND public.operator_row_read('public.commission_questions', tenant_id, id));--> statement-breakpoint
GRANT SELECT ON public.commission_questions TO clinic_operator;--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.commission_questions', s.policy_kind, s.owning_module, s.reader_roles, 'commission_question_ask, commission_question_answer', 'The branch of the treatment or of the asker. The asker reads the own ones, the manager those of the branch; no patient'
  FROM public.scope_map s WHERE s.table_name = 'public.commission_entitlements';--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.commission_questions', 'never');--> statement-breakpoint
CREATE TRIGGER commission_questions_no_truncate BEFORE TRUNCATE ON public.commission_questions FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.commission_questions ENABLE ALWAYS TRIGGER commission_questions_no_truncate;--> statement-breakpoint
CREATE FUNCTION public.commission_questions_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.state <> 'open' OR to_jsonb(NEW) - 'state' - 'answer' - 'answered_by' - 'answered_as' - 'answered_at' <> to_jsonb(OLD) - 'state' - 'answer' - 'answered_by' - 'answered_as' - 'answered_at' THEN
    RAISE EXCEPTION 'commission questions keep what was asked and answered' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER commission_questions_guard BEFORE UPDATE OR DELETE ON public.commission_questions FOR EACH ROW EXECUTE FUNCTION public.commission_questions_guard();--> statement-breakpoint
ALTER TABLE public.commission_questions ENABLE ALWAYS TRIGGER commission_questions_guard;--> statement-breakpoint
INSERT INTO public.notification_types (key, label, recipient_roles, subject_kinds) VALUES
  ('commission_question', 'Ada pertanyaan tentang komisi', '{finance,manager}', '{commission_question}'),
  ('commission_answered', 'Pertanyaan komisi Anda sudah dijawab', '{owner,admin_pusat,manager,facility_head,records_officer,fo_cashier,bc,doctor,nurse,therapist,pharmacist,finance,central_cs,marketing,purchasing,auditor}', '{commission_question}');--> statement-breakpoint
-- As what a person earns on a treatment: the one the commission or the medical record names, or the assistant; null: not theirs.
CREATE FUNCTION public.commission_part_of(p_tenant uuid, p_execution uuid, p_staff uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN p_staff IN (public.commission_performer_of(p_tenant, p_execution), public.treatment_performer_of(p_tenant, p_execution)) THEN 'performer'
              WHEN p_staff = public.commission_assistant_of(p_tenant, p_execution) THEN 'assistant' END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_part_of(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
-- Where one treatment of a person stands: counted with its amount and month, or waiting with the first thing that keeps it out.
CREATE FUNCTION public.commission_treatment_stand(p_tenant uuid, p_execution uuid, p_staff uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.treatment_executions;
  c public.commission_contributions;
  l public.invoice_lines;
  s public.package_sessions;
  cv public.catalog_versions;
  v_part text := public.commission_part_of(p_tenant, p_execution, p_staff);
  v_net bigint;
  v_why text;
  m record;
BEGIN
  SELECT * INTO e FROM public.treatment_executions x WHERE x.tenant_id = p_tenant AND x.id = p_execution;
  SELECT * INTO c FROM public.commission_contributions x WHERE x.tenant_id = p_tenant AND x.staff_id = p_staff AND x.source_kind = 'treatment_execution' AND x.source_id = e.id AND x.contribution_type = v_part;
  v_net := public.commission_net(p_tenant, c.id);
  IF v_net > 0 THEN
    RETURN jsonb_build_object('part', v_part, 'counted', true, 'amount', v_net,
      'month', (SELECT to_char(min(x.accrued_at) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') FROM public.commission_entitlements x WHERE x.tenant_id = p_tenant AND x.contribution_id = c.id));
  END IF;
  SELECT v.* INTO cv FROM public.plan_items t JOIN public.catalog_versions v ON v.tenant_id = t.tenant_id AND v.id = t.catalog_version_id WHERE t.tenant_id = p_tenant AND t.id = e.plan_item_id;
  SELECT x.* INTO s FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND x.reserved_execution_id = e.id LIMIT 1;
  IF s.id IS NULL THEN
    SELECT x.* INTO s FROM public.package_sessions x WHERE x.tenant_id = p_tenant AND cardinality(x.returned_execution_ids) > 0 AND e.id = ANY (x.returned_execution_ids) ORDER BY x.id LIMIT 1;
  END IF;
  SELECT x.* INTO l FROM public.invoice_lines x WHERE x.tenant_id = p_tenant AND x.id = public.commission_execution_line(p_tenant, e.id);
  IF v_part = 'performer' AND public.commission_performer_of(p_tenant, e.id) <> p_staff THEN
    v_why := 'moving'; -- the record already names this person, the commission does not yet (Koreksi Pelaksana)
  ELSIF NOT v_part = ANY (public.commission_item_scopes(p_tenant, cv.id)) THEN
    v_why := 'excluded';
  ELSIF c.id IS NULL AND (public.commission_staff_role(p_tenant, p_staff, v_part) IS NULL
        OR public.commission_rule_at(p_tenant, v_part, p_staff, public.commission_staff_role(p_tenant, p_staff, v_part), cv.item_id, cv.category, false, coalesce((SELECT i.issued_at FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id), e.finished_at)) IS NULL) THEN
    v_why := 'no_rule';
  ELSIF s.id IS NOT NULL THEN
    v_why := CASE WHEN s.reserved_execution_id IS DISTINCT FROM e.id OR s.state = 'reversed' THEN 'session_reversed' WHEN s.state <> 'redeemed' THEN 'session_open' WHEN c.id IS NOT NULL THEN 'taken_back' ELSE 'other' END;
  ELSIF public.package_execution_covered(p_tenant, e.id) THEN
    v_why := 'free';
  ELSIF l.id IS NULL THEN
    v_why := 'unbilled';
  ELSIF l.line_total = 0 THEN
    v_why := 'free';
  ELSE
    SELECT * INTO m FROM public.commission_line_money(p_tenant, l.id);
    v_why := CASE WHEN NOT m.settled THEN 'unpaid' WHEN c.id IS NOT NULL OR m.kept_net <= 0 THEN 'taken_back' ELSE 'other' END;
  END IF;
  RETURN jsonb_build_object('part', v_part, 'counted', false, 'why', v_why, 'invoice', (SELECT i.number FROM public.invoices i WHERE i.tenant_id = p_tenant AND i.id = l.invoice_id));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_treatment_stand(uuid, uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.commission_question_json(p_tenant uuid, q public.commission_questions) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT jsonb_build_object('id', q.id, 'month', q.period_key, 'body', q.body, 'state', q.state, 'asked_at', q.asked_at, 'answer', q.answer, 'answered_at', q.answered_at,
    'answered_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = p_tenant AND s.id = q.answered_by), 'execution_id', q.execution_id, 'entitlement_id', q.entitlement_id,
    'branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = p_tenant AND b.id = q.branch_id),
    'about', CASE
      WHEN q.execution_id IS NOT NULL THEN (SELECT jsonb_build_object('name', cv.name, 'at', e.finished_at, 'stand', public.commission_treatment_stand(p_tenant, e.id, q.staff_id))
             FROM public.treatment_executions e JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
            WHERE e.tenant_id = p_tenant AND e.id = q.execution_id)
      WHEN q.entitlement_id IS NOT NULL THEN (SELECT jsonb_build_object('name', cv.name, 'at', x.accrued_at, 'amount', public.commission_net(p_tenant, c.id), 'invoice', i.number, 'type', c.contribution_type)
             FROM public.commission_entitlements x JOIN public.commission_contributions c ON c.tenant_id = x.tenant_id AND c.id = x.contribution_id
             LEFT JOIN public.invoice_lines l ON l.tenant_id = c.tenant_id AND l.id = c.invoice_line_id LEFT JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
             LEFT JOIN public.catalog_versions cv ON cv.tenant_id = l.tenant_id AND cv.id = l.catalog_version_id
            WHERE x.tenant_id = p_tenant AND x.id = q.entitlement_id) END)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_question_json(uuid, public.commission_questions) FROM PUBLIC;--> statement-breakpoint
-- The reader's own month: every counted treatment they finished, each counted or waiting, and their questions.
CREATE FUNCTION public.commission_mine_treatments(p_month text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET jit = off AS $$
DECLARE
  a record := public.commission_reader();
  v_from timestamptz;
  v_to timestamptz;
  v_assists boolean;
BEGIN
  IF coalesce(p_month, '') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: month' USING ERRCODE = '22023';
  END IF;
  v_from := to_date(p_month || '-01', 'YYYY-MM-DD')::timestamp AT TIME ZONE 'Asia/Jakarta';
  v_to := (to_date(p_month || '-01', 'YYYY-MM-DD') + interval '1 month')::timestamp AT TIME ZONE 'Asia/Jakarta';
  -- a clinic that pays no assistants would only read "belum ada aturan" for every help given
  v_assists := EXISTS (SELECT 1 FROM public.commission_rules r JOIN public.commission_rule_versions v ON v.tenant_id = r.tenant_id AND v.rule_id = r.id AND v.state IN ('active','superseded')
                        WHERE r.tenant_id = a.tenant_id AND r.contribution_type = 'assistant');
  RETURN jsonb_build_object(
    'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', cv.name, 'at', x.finished_at, 'timezone', b.timezone, 'branch', b.name) || public.commission_treatment_stand(a.tenant_id, x.id, a.staff_id) ORDER BY x.finished_at DESC, x.id)
        FROM (SELECT e.* FROM public.treatment_executions e WHERE e.tenant_id = a.tenant_id AND e.state = 'finished' AND e.counted AND e.finished_at >= v_from AND e.finished_at < v_to
                 AND (e.performer_staff_id = a.staff_id OR EXISTS (SELECT 1 FROM public.treatment_performer_corrections k WHERE k.tenant_id = e.tenant_id AND k.execution_id = e.id AND k.to_staff_id = a.staff_id)
                      OR v_assists AND public.treatment_assistant_of(e.tenant_id, e.id) = a.staff_id)) x
        JOIN public.branches b ON b.tenant_id = x.tenant_id AND b.id = x.branch_id JOIN public.plan_items t ON t.tenant_id = x.tenant_id AND t.id = x.plan_item_id
        JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id
       WHERE public.commission_part_of(a.tenant_id, x.id, a.staff_id) IS NOT NULL), '[]'::jsonb),
    'questions', coalesce((SELECT jsonb_agg(public.commission_question_json(a.tenant_id, q) ORDER BY q.asked_at DESC, q.id) FROM public.commission_questions q
        WHERE q.tenant_id = a.tenant_id AND q.staff_id = a.staff_id AND (q.period_key = p_month OR q.state = 'open')), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_mine_treatments(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_mine_treatments(text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.commission_question_ask(p_key text, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_reader();
  v_id uuid;
  v_branch uuid := (SELECT x.branch_id FROM public.tenant_actor_lock() x);
  v_execution uuid;
  v_entitlement uuid;
BEGIN
  SELECT q.id INTO v_id FROM public.commission_questions q WHERE q.tenant_id = a.tenant_id AND q.command_key = p_key;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  IF NOT public.tenant_capability('cashier') THEN
    RAISE EXCEPTION 'ERR_TENANT_SUSPENDED: commission questions are not available now' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'month' - 'body' - 'execution_id' - 'entitlement_id' <> '{}'::jsonb OR length(btrim(coalesce(p ->> 'body', ''))) NOT BETWEEN 3 AND 500
     OR coalesce(p ->> 'month', '') !~ '^\d{4}-(0[1-9]|1[0-2])$' OR p ? 'execution_id' AND p ? 'entitlement_id' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: question' USING ERRCODE = '22023';
  END IF;
  v_execution := (p ->> 'execution_id')::uuid;
  v_entitlement := (p ->> 'entitlement_id')::uuid;
  IF v_execution IS NOT NULL THEN
    SELECT e.branch_id INTO v_branch FROM public.treatment_executions e WHERE e.tenant_id = a.tenant_id AND e.id = v_execution AND e.state = 'finished' AND e.counted AND public.commission_part_of(e.tenant_id, e.id, a.staff_id) IS NOT NULL;
  ELSIF v_entitlement IS NOT NULL THEN
    SELECT x.branch_id INTO v_branch FROM public.commission_entitlements x WHERE x.tenant_id = a.tenant_id AND x.id = v_entitlement AND x.staff_id = a.staff_id;
  END IF;
  IF (v_execution IS NOT NULL OR v_entitlement IS NOT NULL) AND NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not a line of this person' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.commission_questions q WHERE q.tenant_id = a.tenant_id AND q.staff_id = a.staff_id AND q.state = 'open' AND (q.execution_id = v_execution OR q.entitlement_id = v_entitlement)) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_asked' USING ERRCODE = '55000';
  END IF;
  -- a person who asks on and on is answered in person
  IF (SELECT count(*) FROM public.commission_questions q WHERE q.tenant_id = a.tenant_id AND q.staff_id = a.staff_id AND q.state = 'open') >= 20 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: too_many_questions' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.commission_questions (tenant_id, branch_id, staff_id, period_key, execution_id, entitlement_id, body, command_key)
  VALUES (a.tenant_id, v_branch, a.staff_id, p ->> 'month', v_execution, v_entitlement, btrim(p ->> 'body'), p_key) RETURNING id INTO v_id;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, subject_kind, subject_id) VALUES (a.tenant_id, 'commission_question', 'finance', 'commission_question', v_id);
  IF v_branch IS NOT NULL THEN
    INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id) VALUES (a.tenant_id, 'commission_question', 'manager', v_branch, 'commission_question', v_id);
  END IF;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_question_ask(text, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_question_ask(text, jsonb) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.commission_answerer(p_read boolean, OUT tenant_id uuid, OUT staff_id uuid, OUT role text, OUT branch_id uuid)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT x.tenant_id, x.staff_id, x.role, CASE WHEN x.role = 'manager' THEN x.branch_id END INTO tenant_id, staff_id, role, branch_id FROM public.tenant_actor_lock() x;
  IF role IS NULL OR role NOT IN ('owner','finance','manager') AND NOT (p_read AND role = 'auditor') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not answer commission questions' USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_answerer(boolean) FROM PUBLIC;--> statement-breakpoint
-- What waits for an answer first, then what was answered in the last 60 days.
CREATE FUNCTION public.commission_questions_list() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_answerer(true);
BEGIN
  RETURN jsonb_build_object('role', a.role, 'rows', coalesce((SELECT jsonb_agg(public.commission_question_json(a.tenant_id, q) || jsonb_build_object('staff', s.display_name, 'mine', q.staff_id = a.staff_id)
                          ORDER BY q.state DESC, CASE WHEN q.state = 'open' THEN q.asked_at END, q.answered_at DESC, q.id)
      FROM public.commission_questions q JOIN public.staff s ON s.tenant_id = q.tenant_id AND s.id = q.staff_id
     WHERE q.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR q.branch_id = a.branch_id) AND (q.state = 'open' OR q.answered_at > clock_timestamp() - interval '60 days')), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_questions_list() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_questions_list() TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.commission_question_answer(p_question uuid, p_answer text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.commission_answerer(false);
  q public.commission_questions;
  v_answer text := btrim(coalesce(p_answer, ''));
BEGIN
  SELECT * INTO q FROM public.commission_questions x WHERE x.tenant_id = a.tenant_id AND x.id = p_question AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) FOR UPDATE;
  IF q.id IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: question not found' USING ERRCODE = 'P0002';
  END IF;
  IF q.staff_id = a.staff_id THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: own_question' USING ERRCODE = '42501';
  END IF;
  IF length(v_answer) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: answer' USING ERRCODE = '22023';
  END IF;
  IF q.state = 'answered' THEN
    IF q.answered_by = a.staff_id AND q.answer = v_answer THEN
      RETURN q.id;
    END IF;
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: already_answered' USING ERRCODE = '55000';
  END IF;
  UPDATE public.commission_questions SET state = 'answered', answer = v_answer, answered_by = a.staff_id, answered_as = a.role, answered_at = clock_timestamp() WHERE tenant_id = q.tenant_id AND id = q.id;
  INSERT INTO public.notifications (tenant_id, type, recipient_staff_id, subject_kind, subject_id) VALUES (q.tenant_id, 'commission_answered', q.staff_id, 'commission_question', q.id);
  RETURN q.id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.commission_question_answer(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.commission_question_answer(uuid, text) TO clinic_app;
