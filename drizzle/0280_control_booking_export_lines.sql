-- 0280_control_booking_export_lines: c-care-3
-- 1. The appointment made for a control visit closes the request of the treatment room, and is stored with it. When that appointment, or the one it was
--    moved to, is cancelled or the patient does not come, a new request stands in the list of the front desk. The old request stays as it is.
-- 2. The clinic export holds the purpose of a visit and the material lines of every finished treatment.
-- Replaced from their last bodies: control_request_list (0242), export_snapshot_read (0255). Expand only; no row is rewritten.

ALTER TABLE public.control_visit_requests ADD COLUMN appointment_id uuid;--> statement-breakpoint
ALTER TABLE public.control_visit_requests ADD COLUMN reopens uuid;--> statement-breakpoint
ALTER TABLE public.control_visit_requests ADD COLUMN again text;--> statement-breakpoint
ALTER TABLE public.control_visit_requests ADD CONSTRAINT control_visit_requests_booked_check CHECK (appointment_id IS NULL OR outcome IS NOT DISTINCT FROM 'booked');--> statement-breakpoint
ALTER TABLE public.control_visit_requests ADD CONSTRAINT control_visit_requests_again_check CHECK ((reopens IS NULL) = (again IS NULL) AND (again IS NULL OR again IN ('cancelled','no_show')));--> statement-breakpoint
ALTER TABLE public.control_visit_requests ADD CONSTRAINT control_visit_requests_appointment_fk FOREIGN KEY (tenant_id, branch_id, appointment_id) REFERENCES public.appointments(tenant_id, branch_id, id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE public.control_visit_requests ADD CONSTRAINT control_visit_requests_reopens_fk FOREIGN KEY (tenant_id, reopens) REFERENCES public.control_visit_requests(tenant_id, id) ON DELETE restrict;--> statement-breakpoint
CREATE UNIQUE INDEX control_visit_requests_reopens_key ON public.control_visit_requests USING btree (tenant_id, reopens) WHERE reopens IS NOT NULL;--> statement-breakpoint
CREATE INDEX control_visit_requests_appointment_idx ON public.control_visit_requests USING btree (tenant_id, appointment_id) WHERE appointment_id IS NOT NULL;--> statement-breakpoint

-- Called by the booking command in its own transaction, after booking_create: all chosen requests close with this appointment, or nothing is booked.
CREATE FUNCTION public.control_requests_booked(p_requests uuid[], p_appointment uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  ap public.appointments;
  c public.control_visit_requests;
  v_ids uuid[];
  v_patients uuid[];
  x uuid;
BEGIN
  SELECT * INTO a FROM public.tenant_actor_lock();
  IF a.role IS NULL OR a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not close a control visit request' USING ERRCODE = '42501';
  END IF;
  v_ids := ARRAY(SELECT DISTINCT i FROM unnest(p_requests) i WHERE i IS NOT NULL ORDER BY i);
  IF cardinality(v_ids) NOT BETWEEN 1 AND 20 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: control_requests' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO ap FROM public.appointments o WHERE o.tenant_id = a.tenant_id AND o.id = p_appointment;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: appointment not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.booking_branch(a.tenant_id, a.staff_id, a.role, ap.branch_id);
  -- A hold may end without a word, so only a real booking counts.
  IF ap.state NOT IN ('booked','confirmed') OR ap.starts_at < clock_timestamp() - interval '1 minute' THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: not_scheduled' USING ERRCODE = '55000';
  END IF;
  v_patients := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, ap.patient_id));
  FOREACH x IN ARRAY v_ids LOOP
    SELECT * INTO c FROM public.control_visit_requests r WHERE r.tenant_id = a.tenant_id AND r.id = x FOR UPDATE;
    IF NOT FOUND OR c.branch_id <> ap.branch_id
       OR NOT EXISTS (SELECT 1 FROM public.visits v WHERE v.tenant_id = c.tenant_id AND v.id = c.visit_id AND v.patient_id = ANY (v_patients)) THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: request not found' USING ERRCODE = 'P0002';
    ELSIF c.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: control_closed' USING ERRCODE = '55000';
    END IF;
    UPDATE public.control_visit_requests SET outcome = 'booked', appointment_id = ap.id, closed_by = a.staff_id, closed_as = a.role, closed_at = clock_timestamp()
     WHERE tenant_id = c.tenant_id AND id = c.id;
    PERFORM public.audit_append('settings_change', 'control_visit_request', c.id, 'success', 'control_visit_booked');
  END LOOP;
  RETURN cardinality(v_ids);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_requests_booked(uuid[], uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_requests_booked(uuid[], uuid) TO clinic_app;--> statement-breakpoint

-- SECURITY INVOKER as appointments_followup_no_show (0108): appointments change only inside definers. Not when the room asked again, or settled it, since.
CREATE FUNCTION public.appointments_control_again() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  c public.control_visit_requests;
  v_id uuid;
BEGIN
  IF OLD.state NOT IN ('booked','confirmed') OR NEW.state NOT IN ('cancelled','no_show') THEN
    RETURN NEW;
  END IF;
  FOR c IN
    WITH RECURSIVE chain(id) AS ( -- this appointment and the ones that were moved to it
      SELECT NEW.id
      UNION
      SELECT o.id FROM chain JOIN public.appointments o ON o.tenant_id = NEW.tenant_id AND o.patient_id = NEW.patient_id AND o.rescheduled_to = chain.id)
    SELECT r.* FROM chain JOIN public.control_visit_requests r ON r.tenant_id = NEW.tenant_id AND r.appointment_id = chain.id
     WHERE NOT EXISTS (SELECT 1 FROM public.control_visit_requests n WHERE n.tenant_id = r.tenant_id AND n.execution_id = r.execution_id AND n.id <> r.id AND n.asked_at > r.asked_at)
     ORDER BY r.id
  LOOP
    v_id := NULL;
    INSERT INTO public.control_visit_requests (tenant_id, branch_id, visit_id, execution_id, wanted_on, asked_by, asked_as, reopens, again)
    VALUES (c.tenant_id, c.branch_id, c.visit_id, c.execution_id, c.wanted_on, c.asked_by, c.asked_as, c.id, NEW.state)
    ON CONFLICT DO NOTHING RETURNING id INTO v_id;
    IF v_id IS NOT NULL THEN
      INSERT INTO public.notifications (tenant_id, type, recipient_role, branch_id, subject_kind, subject_id, raised_by)
      VALUES (c.tenant_id, 'control_asked', 'fo_cashier', c.branch_id, 'control_visit_request', v_id, c.asked_by);
    END IF;
  END LOOP;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.appointments_control_again() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER appointments_control_again AFTER UPDATE OF state ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.appointments_control_again();--> statement-breakpoint
ALTER TABLE public.appointments ENABLE ALWAYS TRIGGER appointments_control_again;--> statement-breakpoint

-- 0242 body. New: `again`, why the request stands here once more.
CREATE OR REPLACE FUNCTION public.control_request_list(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF a.role NOT IN ('fo_cashier','central_cs') THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read control visit requests' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, p_branch);
  RETURN jsonb_build_object('today', public.safety_today(b.tenant_id, b.id), 'requests', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', c.id, 'patient_id', p.id, 'patient_name', p.full_name, 'patient_mrn', p.mrn, 'treatment', cv.name, 'treated_on', (e.finished_at AT TIME ZONE b.timezone)::date,
             'wanted_on', c.wanted_on, 'asked_by', s.display_name, 'again', c.again,
             'next_on', (SELECT min((ap.starts_at AT TIME ZONE b.timezone)::date) FROM public.appointments ap WHERE ap.tenant_id = c.tenant_id AND ap.branch_id = c.branch_id
                           AND ap.patient_id = ANY (public.patient_cluster(c.tenant_id, p.id)) AND ap.starts_at > clock_timestamp() AND public.appointment_live(ap))) ORDER BY c.wanted_on, c.asked_at, c.id)
      FROM public.control_visit_requests c JOIN public.visits v ON v.tenant_id = c.tenant_id AND v.id = c.visit_id JOIN public.patients p ON p.tenant_id = v.tenant_id AND p.id = public.patient_canonical(v.tenant_id, v.patient_id)
      JOIN public.treatment_executions e ON e.tenant_id = c.tenant_id AND e.id = c.execution_id JOIN public.plan_items t ON t.tenant_id = e.tenant_id AND t.id = e.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = t.tenant_id AND cv.id = t.catalog_version_id JOIN public.staff s ON s.tenant_id = c.tenant_id AND s.id = c.asked_by
     WHERE c.tenant_id = b.tenant_id AND c.branch_id = b.id AND c.closed_at IS NULL), '[]'::jsonb));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.control_request_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.control_request_list(uuid) TO clinic_app;--> statement-breakpoint

-- 0255 body. New: visits.purpose and treatment_materials.
CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid := public.app_tenant_id();
  x public.tenant_exports;
  v_state text;
  v_legal text;
BEGIN
  IF v_tenant IS NULL OR public.app_staff_id() IS NOT NULL OR public.app_acting_role() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: export_snapshot_read requires staffless roleless tenant context' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO x FROM public.tenant_exports e WHERE e.tenant_id = v_tenant AND e.id = p_export;
  IF NOT FOUND OR x.state <> 'running' OR x.generation <> p_gen OR x.lease_until IS NULL OR x.lease_until <= clock_timestamp() THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: lease_lost' USING ERRCODE = '55000';
  END IF;
  SELECT r.lifecycle_state INTO v_state FROM public.tenants_registry r WHERE r.id = v_tenant;
  IF v_state IS NULL OR v_state NOT IN ('live','suspended','exit') THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: tenant_%', coalesce(v_state, 'unknown') USING ERRCODE = '55000';
  END IF;
  SELECT t.legal_name INTO v_legal FROM public.tenants t WHERE t.id = v_tenant;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_tenant, 'legal_name', coalesce(v_legal, '')),
    'tenant_keys', coalesce((
      SELECT jsonb_agg(jsonb_build_object('version', k.version, 'wrapped', k.wrapped) ORDER BY k.version ASC)
        FROM public.tenant_data_keys k WHERE k.tenant_id = v_tenant
    ), '[]'::jsonb),
    'patients', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_date', p.birth_date, 'sex', p.sex,
        'identity_type', p.identity_type, 'identity_enc', p.identity_enc, 'religion', p.religion,
        'occupation', p.occupation, 'education', p.education, 'marital_status', p.marital_status,
        'address', p.address, 'ihs_patient_id', p.ihs_patient_id, 'registered_branch_id', p.registered_branch_id,
        'created_at', p.created_at,
        'phone', (SELECT cp.value FROM public.contact_points cp WHERE cp.tenant_id = p.tenant_id AND cp.patient_id = p.id AND cp.is_primary LIMIT 1)
      ) ORDER BY p.id ASC)
      FROM public.patients p WHERE p.tenant_id = v_tenant
    ), '[]'::jsonb),
    'visits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id, 'branch_id', v.branch_id, 'branch_name', b.name, 'patient_id', v.patient_id,
        'kind', v.kind, 'checked_in_at', v.checked_in_at, 'closed_at', v.closed_at, 'purpose', v.purpose -- 0280
      ) ORDER BY v.checked_in_at ASC, v.id ASC)
      FROM public.visits v JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id
      WHERE v.tenant_id = v_tenant
    ), '[]'::jsonb),
    'record_versions', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rv.id, 'branch_id', rv.branch_id, 'branch_name', b.name, 'examination_id', rv.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'version', rv.version, 'kind', rv.kind,
        'author_name', st.display_name, 'signed_at', e.signed_at, 'created_at', rv.created_at, 'content', rv.content
      ) ORDER BY rv.created_at ASC, rv.id ASC)
      FROM public.record_versions rv
      JOIN public.examinations e ON e.tenant_id = rv.tenant_id AND e.id = rv.examination_id
      JOIN public.branches b ON b.tenant_id = rv.tenant_id AND b.id = rv.branch_id
      JOIN public.staff st ON st.tenant_id = rv.tenant_id AND st.id = rv.created_by
      WHERE rv.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- HYG-AUDIT-55 (0169): the signed addenda, the only late clinical entry (Pasal 30(6)); exported with the records.
    'record_addenda', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ad.id, 'branch_id', ad.branch_id, 'branch_name', b.name, 'examination_id', ad.examination_id,
        'visit_id', e.visit_id, 'patient_id', e.patient_id, 'seq', ad.seq, 'base_version_id', ad.base_version_id,
        'body', ad.body, 'reason', ad.reason, 'content_hash', ad.content_hash, 'author_name', st.display_name,
        'created_as', ad.created_as, 'created_at', ad.created_at
      ) ORDER BY ad.created_at ASC, ad.id ASC)
      FROM public.record_addenda ad
      JOIN public.examinations e ON e.tenant_id = ad.tenant_id AND e.id = ad.examination_id
      JOIN public.branches b ON b.tenant_id = ad.tenant_id AND b.id = ad.branch_id
      JOIN public.staff st ON st.tenant_id = ad.tenant_id AND st.id = ad.created_by
      WHERE ad.tenant_id = v_tenant
    ), '[]'::jsonb),
    -- 0242: every finished treatment with the signed notes of the person who gave the care; exported with the records.
    'treatments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'treatment', cv.name, 'outcome', te.outcome,
        'started_at', te.started_at, 'finished_at', te.finished_at,
        'performer', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = te.tenant_id AND st.id = public.treatment_performer_of(te.tenant_id, te.id)),
        'note_version', tn.version, 'note_kind', tn.kind, 'note', tn.body, 'reason', tn.reason, 'signed_as', tn.signed_as, 'signed_at', tn.signed_at, 'content_hash', tn.content_hash,
        'signed_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tn.tenant_id AND st.id = tn.signed_by)
      ) ORDER BY te.finished_at ASC, te.id ASC, tn.version ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      JOIN public.plan_items ti ON ti.tenant_id = te.tenant_id AND ti.id = te.plan_item_id
      JOIN public.catalog_versions cv ON cv.tenant_id = ti.tenant_id AND cv.id = ti.catalog_version_id
      LEFT JOIN public.treatment_notes tn ON tn.tenant_id = te.tenant_id AND tn.execution_id = te.id AND tn.signed_at IS NOT NULL
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    -- 0280: what each finished treatment used, as recorded: one row per material and batch. Bulk material is an estimate and has no batch.
    'treatment_materials', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', te.id, 'branch_id', te.branch_id, 'patient_id', tv.patient_id, 'visit_id', te.visit_id, 'material', it.name, 'unit', it.unit,
        'amount', ml.quantity, 'batch_no', sb.batch_no, 'expiry', sb.expiry, 'estimated', ml.estimated
      ) ORDER BY te.finished_at ASC, te.id ASC, it.name ASC, sb.expiry ASC, ml.id ASC)
      FROM public.treatment_executions te
      JOIN public.visits tv ON tv.tenant_id = te.tenant_id AND tv.id = te.visit_id
      -- the rule of treatment_requests (0081), joined once for the whole clinic
      JOIN public.material_requests mr ON mr.tenant_id = te.tenant_id AND mr.branch_id = te.branch_id AND mr.visit_id = te.visit_id AND mr.state <> 'cancelled'
       AND (mr.id = te.material_request_id OR mr.plan_item_id = te.plan_item_id)
       AND NOT EXISTS (SELECT 1 FROM public.treatment_executions o WHERE o.tenant_id = mr.tenant_id AND o.material_request_id = mr.id AND o.id <> te.id)
      JOIN public.material_consumption_lines ml ON ml.tenant_id = mr.tenant_id AND ml.request_id = mr.id AND ml.quantity > 0
      JOIN (SELECT si.id, si.unit, lb.name FROM public.stock_items si CROSS JOIN LATERAL public.stock_item_label(si.tenant_id, si.catalog_item_id) lb
             WHERE si.tenant_id = v_tenant) it ON it.id = ml.item_id
      LEFT JOIN public.stock_batches sb ON sb.tenant_id = ml.tenant_id AND sb.id = ml.batch_id
      WHERE te.tenant_id = v_tenant AND te.state = 'finished'
    ), '[]'::jsonb),
    'media', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'patient_id', m.patient_id, 'content_type', m.content_type, 'sha256', m.sha256,
        'content_b64', encode(bl.content, 'base64')
      ) ORDER BY m.created_at ASC, m.id ASC)
      FROM public.clinical_media m
      JOIN public.clinical_media_blobs bl ON bl.tenant_id = m.tenant_id AND bl.sha256 = m.sha256
      WHERE m.tenant_id = v_tenant AND m.removed_at IS NULL
    ), '[]'::jsonb),
    'invoices', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', i.id, 'branch_id', i.branch_id, 'patient_id', i.patient_id, 'visit_id', i.visit_id,
        'number', i.number, 'state', i.state, 'issued_at', i.issued_at, 'created_at', i.created_at
      ) ORDER BY i.created_at ASC, i.id ASC)
      FROM public.invoices i WHERE i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'invoice_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', l.id, 'invoice_id', l.invoice_id, 'item_id', l.item_id, 'quantity', l.quantity,
        'unit_price', l.unit_price, 'discount', l.discount, 'line_total', l.line_total,
        'tax_category', l.tax_category, 'vat_base', l.vat_base, 'vat_amount', l.vat_amount, 'created_at', l.created_at
      ) ORDER BY l.created_at ASC, l.id ASC)
      FROM public.invoice_lines l WHERE l.tenant_id = v_tenant
    ), '[]'::jsonb),
    'payments', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', y.id, 'branch_id', y.branch_id, 'invoice_id', y.invoice_id, 'patient_id', y.patient_id,
        'method', y.method, 'amount', y.amount, 'is_simulated', y.is_simulated, 'received_at', y.received_at
      ) ORDER BY y.received_at ASC, y.id ASC)
      FROM public.payments y WHERE y.tenant_id = v_tenant
    ), '[]'::jsonb),
    'packages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pk.id, 'sold_branch_id', pk.sold_branch_id, 'patient_id', pk.patient_id, 'invoice_id', pk.invoice_id,
        'item_id', pk.item_id, 'price', pk.price, 'state', pk.state, 'validity_end', pk.validity_end, 'created_at', pk.created_at
      ) ORDER BY pk.created_at ASC, pk.id ASC)
      FROM public.packages pk WHERE pk.tenant_id = v_tenant
    ), '[]'::jsonb),
    'balance_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', be.id, 'account_id', be.account_id, 'patient_id', ba.patient_id, 'branch_id', be.branch_id,
        'kind', be.kind, 'amount', be.amount, 'balance_after', be.balance_after, 'created_at', be.created_at
      ) ORDER BY be.seq ASC, be.id ASC)
      FROM public.balance_entries be
      JOIN public.balance_accounts ba ON ba.tenant_id = be.tenant_id AND ba.id = be.account_id
      WHERE be.tenant_id = v_tenant
    ), '[]'::jsonb),
    'receivables', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', rc.id, 'branch_id', rc.branch_id, 'patient_id', rc.patient_id, 'visit_id', rc.visit_id,
        'amount', rc.amount, 'collected_amount', rc.collected_amount, 'written_off_amount', rc.written_off_amount,
        'state', rc.state, 'created_at', rc.created_at
      ) ORDER BY rc.created_at ASC, rc.id ASC)
      FROM public.receivables rc WHERE rc.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_entries', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', je.id, 'kind', je.kind, 'event', je.event, 'source_kind', je.source_kind,
        'source_id', je.source_id, 'business_date', je.business_date, 'period', je.period, 'posted_at', je.posted_at
      ) ORDER BY je.posted_at ASC, je.id ASC)
      FROM public.journal_entries je WHERE je.tenant_id = v_tenant
    ), '[]'::jsonb),
    'journal_lines', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', jl.id, 'entry_id', jl.entry_id, 'account_id', jl.account_id, 'branch_id', jl.branch_id,
        'debit', jl.debit, 'credit', jl.credit
      ) ORDER BY jl.id ASC)
      FROM public.journal_lines jl WHERE jl.tenant_id = v_tenant
    ), '[]'::jsonb),
    'leads', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ld.id, 'branch_id', ld.branch_id, 'source', ld.source, 'patient_id', ld.patient_id,
        'contact_name_enc', ld.contact_name_enc, 'contact_phone', ld.contact_phone, 'stage', ld.stage, 'created_at', ld.created_at
      ) ORDER BY ld.created_at ASC, ld.id ASC)
      FROM public.leads ld WHERE ld.tenant_id = v_tenant
    ), '[]'::jsonb),
    'conversations', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cv.id, 'branch_id', cv.branch_id, 'patient_id', cv.patient_id, 'contact_wa_id', cv.contact_wa_id,
        'contact_name_enc', cv.contact_name_enc, 'state', cv.state, 'last_inbound_at', cv.last_inbound_at, 'created_at', cv.created_at
      ) ORDER BY cv.created_at ASC, cv.id ASC)
      FROM public.conversations cv WHERE cv.tenant_id = v_tenant
    ), '[]'::jsonb),
    'messages', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ms.id, 'conversation_id', ms.conversation_id, 'direction', ms.direction, 'kind', ms.kind,
        'body_enc', ms.body_enc, 'status', ms.status, 'created_at', ms.created_at
      ) ORDER BY ms.created_at ASC, ms.id ASC)
      FROM public.messages ms WHERE ms.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.export_snapshot_read(uuid, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.export_snapshot_read(uuid, integer) TO clinic_app;
