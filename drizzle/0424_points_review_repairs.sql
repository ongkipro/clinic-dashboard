-- 0424_points_review_repairs: x-b-clinical
-- Repairs of the outside review of 0370. Replaced from their last bodies (0370): marks_from_session (two points at one place both arrive; a product that
-- left the catalog is neither lost nor doubled; the read of the earlier session is audited; an emptied session is not found) and export_snapshot_read
-- (every version of the points instead of the newest one, which the file never showed). Same signatures and rights. Expand only; no row is changed.
CREATE OR REPLACE FUNCTION public.marks_from_session(p_exam uuid, p_execution uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  e public.examinations := public.exam_draft_late(p_exam);
  x public.treatment_executions;
  q jsonb;
  v_version uuid;
  v_label text;
  v_n integer := 0;
  v_had uuid[]; -- the action points that stood in the draft before this press
  v_points jsonb;
BEGIN
  SELECT t.* INTO x FROM public.treatment_executions t JOIN public.visits o ON o.tenant_id = t.tenant_id AND o.id = t.visit_id
   WHERE t.tenant_id = e.tenant_id AND t.id = p_execution AND t.state = 'finished' AND t.visit_id <> e.visit_id
     AND o.patient_id = ANY (public.patient_cluster(e.tenant_id, public.patient_canonical(e.tenant_id, (SELECT v.patient_id FROM public.visits v WHERE v.tenant_id = e.tenant_id AND v.id = e.visit_id))));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: session not found' USING ERRCODE = 'P0002';
  END IF;
  v_points := public.treatment_points_json(x.tenant_id, x.id) -> 'points';
  IF coalesce(jsonb_array_length(v_points), 0) = 0 THEN -- never written down, or emptied since the screen was opened
    RAISE EXCEPTION 'ERR_NOT_FOUND: session has no points' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'treatment_execution', x.id, 'success', 'treatment_points_viewed');
  v_had := ARRAY(SELECT k.id FROM public.face_map_marks k WHERE k.tenant_id = e.tenant_id AND k.examination_id = e.id AND k.layer = 'tindakan');
  FOR q IN SELECT o.p FROM jsonb_array_elements(v_points) WITH ORDINALITY o(p, n) ORDER BY o.n LOOP
    v_version := NULL;
    v_label := q ->> 'label';
    IF q ? 'item_id' THEN
      SELECT v.id INTO v_version FROM public.catalog_versions v WHERE v.tenant_id = e.tenant_id AND v.item_id = (q ->> 'item_id')::uuid AND v.state = 'active';
      IF v_version IS NULL THEN -- no longer in the catalog: its name stays readable
        v_label := left(v_label || ' (' || (q ->> 'name') || ')', 120);
      END IF;
    END IF;
    -- the same place with the same product; a product no longer in the catalog is known by the name in the label
    IF NOT EXISTS (SELECT 1 FROM public.face_map_marks k LEFT JOIN public.catalog_versions kv ON kv.tenant_id = k.tenant_id AND kv.id = k.catalog_version_id
                    WHERE k.tenant_id = e.tenant_id AND k.id = ANY (v_had) AND k.template = q ->> 'template' AND k.x = (q ->> 'x')::integer AND k.y = (q ->> 'y')::integer
                      AND (kv.item_id IS NOT DISTINCT FROM (q ->> 'item_id')::uuid OR q ? 'item_id' AND v_version IS NULL AND k.catalog_version_id IS NULL AND k.label = v_label)) THEN
      IF v_version IS NOT NULL THEN
        PERFORM public.exam_version(e.tenant_id, v_version, ARRAY['service','product','material']);
      END IF;
      INSERT INTO public.face_map_marks (tenant_id, branch_id, examination_id, template, layer, x, y, label, catalog_version_id, dose_micro, dose_unit)
      VALUES (e.tenant_id, e.branch_id, e.id, q ->> 'template', 'tindakan', (q ->> 'x')::integer, (q ->> 'y')::integer, v_label, v_version, (q ->> 'dose_micro')::bigint, q ->> 'dose_unit');
      v_n := v_n + 1;
    END IF;
  END LOOP;
  IF v_n = 0 THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: points_present' USING ERRCODE = '55000';
  END IF;
  PERFORM public.exam_changed(e.branch_id, NULL, 'examination', e.id, 'marks_from_session', '{}'::jsonb);
  RETURN v_n;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.export_snapshot_read(p_export uuid, p_gen integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
    -- 0424: every version of the points and doses really given; a signed correction has its own reason and seal.
    'treatment_points', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'execution_id', tp.execution_id, 'branch_id', tp.branch_id, 'patient_id', pv.patient_id, 'visit_id', tp.visit_id, 'version', tp.version, 'points', tp.points,
        'saved_by', (SELECT st.display_name FROM public.staff st WHERE st.tenant_id = tp.tenant_id AND st.id = tp.saved_by), 'saved_as', tp.saved_as, 'saved_at', tp.saved_at,
        'reason', tp.reason, 'signed_at', tp.signed_at, 'content_hash', tp.content_hash
      ) ORDER BY tp.execution_id ASC, tp.version ASC)
      FROM public.treatment_points tp
      JOIN public.visits pv ON pv.tenant_id = tp.tenant_id AND pv.id = tp.visit_id
      WHERE tp.tenant_id = v_tenant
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
      FROM public.payments_now y WHERE y.tenant_id = v_tenant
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
$function$;
