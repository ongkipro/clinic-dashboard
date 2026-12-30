-- 0665_staff_name_and_email: lane orang-staf (wave 37).
-- 1. Staff name correction: append-only history (staff_name_changes), writer staff_name_set (Owner anyone incl. self; Admin Pusat non-privileged colleagues),
--    reader staff_name_history, updating staff.display_name and any pending return invitation. Audit row holds ids and code only.
-- 2. Historical staff name on signed papers: internal staff_name_at(tenant, staff, at), wired into record_copy_data (0545), record_addenda_json (0169),
--    prescription_copy (0593), letter_get (0190), po_facts (0234), and consent_document (0276).
-- 3. New sign-in e-mail via Pulihkan Akses only: nullable old_email/new_email on account_recovery_grants (guarded immutable), five-argument
--    account_recovery_issue (four-argument kept as wrapper), account_recovery_lookup returning target address, three-argument account_recovery_use
--    (two-argument kept for previous image, refusing grants with new_email).
-- Expand-only: one new table, two nullable columns, new function overloads without DEFAULT; older image continues serving.

CREATE TABLE public.staff_name_changes (
  id uuid PRIMARY KEY DEFAULT public.uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  old_name text NOT NULL,
  new_name text NOT NULL,
  reason text NOT NULL,
  changed_by uuid NOT NULL,
  changed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  CONSTRAINT staff_name_changes_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT staff_name_changes_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT staff_name_changes_staff_fk FOREIGN KEY (tenant_id, staff_id) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT staff_name_changes_changed_by_fk FOREIGN KEY (tenant_id, changed_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT staff_name_changes_names_check CHECK (old_name <> new_name),
  CONSTRAINT staff_name_changes_reason_check CHECK (length(btrim(reason)) BETWEEN 5 AND 300)
);--> statement-breakpoint
CREATE INDEX staff_name_changes_staff_idx ON public.staff_name_changes (tenant_id, staff_id, changed_at);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES
  ('public.staff_name_changes', 'tenant-shared', 'org', '{}', 'staff_name_set (src/modules/org/staff)', 'none; the staff member');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.staff_name_changes', 'never');--> statement-breakpoint
ALTER TABLE public.staff_name_changes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
REVOKE ALL ON TABLE public.staff_name_changes FROM PUBLIC;--> statement-breakpoint

CREATE FUNCTION public.staff_name_changes_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'ERR_IMMUTABLE: staff_name_changes rows are never updated or deleted' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_name_changes_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER staff_name_changes_guard BEFORE UPDATE OR DELETE ON public.staff_name_changes FOR EACH ROW EXECUTE FUNCTION public.staff_name_changes_guard();--> statement-breakpoint
ALTER TABLE public.staff_name_changes ENABLE ALWAYS TRIGGER staff_name_changes_guard;--> statement-breakpoint
CREATE TRIGGER staff_name_changes_no_truncate BEFORE TRUNCATE ON public.staff_name_changes FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.staff_name_changes ENABLE ALWAYS TRIGGER staff_name_changes_no_truncate;--> statement-breakpoint

-- The name this staff member carried at p_at (NULL = current name). Internal; called by signed-paper readers below.
CREATE FUNCTION public.staff_name_at(p_tenant uuid, p_staff uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(
    (SELECT c.old_name FROM public.staff_name_changes c
      WHERE c.tenant_id = p_tenant AND c.staff_id = p_staff AND c.changed_at > p_at
      ORDER BY c.changed_at, c.id LIMIT 1),
    (SELECT s.display_name FROM public.staff s
      WHERE s.tenant_id = p_tenant AND s.id = p_staff))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_name_at(uuid, uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint

-- Correct a staff member's display name. Owner: anyone incl. self; Admin Pusat: non-privileged colleagues only.
CREATE FUNCTION public.staff_name_set(p_staff uuid, p_seen text, p_name text, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_cur text;
  v_name text;
  v_reason text;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  SELECT s.display_name INTO v_cur FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  v_name := btrim(regexp_replace(p_name, '\s+', ' ', 'g'));
  IF v_name IS NULL OR length(v_name) NOT BETWEEN 2 AND 120 OR v_name ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: name' USING ERRCODE = '22023';
  END IF;
  v_reason := btrim(p_reason);
  IF v_reason IS NULL OR length(v_reason) NOT BETWEEN 5 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  IF v_name = v_cur THEN
    IF p_seen IS DISTINCT FROM v_cur THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'ERR_INVALID_INPUT: same_name' USING ERRCODE = '22023';
  END IF;
  IF p_seen IS DISTINCT FROM v_cur THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: name_moved' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.staff_name_changes (tenant_id, staff_id, old_name, new_name, reason, changed_by)
  VALUES (a.tenant_id, p_staff, v_cur, v_name, v_reason, a.staff_id);
  UPDATE public.staff SET display_name = v_name WHERE tenant_id = a.tenant_id AND id = p_staff;
  UPDATE public.staff_invitations SET display_name = v_name
   WHERE tenant_id = a.tenant_id AND return_staff_id = p_staff AND state = 'pending';
  PERFORM public.audit_append('settings_change', 'staff', p_staff, 'success', 'staff_name_changed');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_name_set(uuid, text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_name_set(uuid, text, text, text) TO clinic_app;--> statement-breakpoint

CREATE FUNCTION public.staff_name_history(p_staff uuid)
RETURNS TABLE (old_name text, new_name text, reason text, changed_by_name text, changed_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
BEGIN
  SELECT * INTO a FROM public.staff_admin();
  IF NOT EXISTS (SELECT 1 FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = p_staff) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.staff_admin_may_touch(a.tenant_id, a.role, p_staff) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: this staff member is managed by the owner' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT c.old_name AS old_name, c.new_name AS new_name, c.reason AS reason,
           b.display_name AS changed_by_name, c.changed_at AS changed_at
      FROM public.staff_name_changes c
      JOIN public.staff b ON b.tenant_id = c.tenant_id AND b.id = c.changed_by
     WHERE c.tenant_id = a.tenant_id AND c.staff_id = p_staff
     ORDER BY c.changed_at DESC, c.id DESC;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.staff_name_history(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.staff_name_history(uuid) TO clinic_app;--> statement-breakpoint

-- Row 2: signed papers keep the name of the day they were signed.

-- record_copy_data: body of 0545_patient_contact_wishes.sql (line 357).
CREATE OR REPLACE FUNCTION public.record_copy_data(p_request uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.record_copy_actor();
  q public.record_copy_requests;
  pt public.patients;
BEGIN
  SELECT * INTO q FROM public.record_copy_requests x WHERE x.tenant_id = a.tenant_id AND x.id = p_request;
  IF NOT FOUND OR q.branch_id <> a.branch_id OR q.requested_by <> a.staff_id AND NOT EXISTS (
       SELECT 1 FROM public.record_copy_tasks t JOIN public.data_subject_requests r ON r.tenant_id = t.tenant_id AND r.id = t.request_id
         JOIN LATERAL public.record_copy_task_copy(t) c ON c.id = q.id
        WHERE t.tenant_id = a.tenant_id AND t.branch_id = a.branch_id
          AND (t.approved_at IS NULL AND r.state <> 'closed' OR t.approved_at > clock_timestamp() - interval '30 days' OR r.state <> 'closed' AND public.record_copy_task_stale(t))) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: copy request not found' USING ERRCODE = 'P0002';
  END IF;
  -- The content is read now: after a later signature it would not be what stands in the file.
  IF (q.requested_by <> a.staff_id OR EXISTS (SELECT 1 FROM public.record_copy_tasks t WHERE t.tenant_id = q.tenant_id AND t.copy_request_id = q.id))
     AND public.record_copy_outdated(q) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: copy_outdated' USING ERRCODE = '55000';
  END IF;
  SELECT * INTO pt FROM public.patients WHERE tenant_id = q.tenant_id AND id = q.patient_id;
  PERFORM public.audit_append('export', 'record_copy_request', q.id, 'success', 'record_copy_rendered');
  RETURN jsonb_build_object(
    'request_id', q.id, 'requested_at', q.requested_at,
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id),
    'patient', jsonb_build_object('name', pt.full_name, 'mrn', pt.mrn, 'birth_date', pt.birth_date),
    'scope', jsonb_build_object('all_branches', q.all_branches, 'consented_on', q.consented_on, 'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = q.tenant_id AND b.id = q.branch_id)),
    'clinic', (SELECT legal_name FROM public.tenants WHERE id = q.tenant_id),
    'service', public.patient_wish_json(q.tenant_id, q.patient_id), -- FF-6: what the clinic noted about how she wants to be served
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object(
                 'checked_in_at', v.checked_in_at, 'branch_name', b.name, 'timezone', b.timezone,
                 'author_name', public.staff_name_at(e.tenant_id, e.author_id, e.signed_at),
                 'signed_at', e.signed_at, 'signed_as', e.signed_as,
                 'signer_name', public.staff_name_at(e.tenant_id, e.signed_by, e.signed_at),
                 'signer_sip', (SELECT c.number FROM public.staff_credentials c
                                 WHERE c.tenant_id = e.tenant_id AND c.staff_id = e.signed_by AND c.kind = 'sip' AND c.state = 'verified'
                                   AND c.branch_id = e.branch_id AND c.valid_from <= (e.signed_at AT TIME ZONE b.timezone)::date
                                   AND (c.expires_on IS NULL OR c.expires_on >= (e.signed_at AT TIME ZONE b.timezone)::date)
                                 ORDER BY c.valid_from DESC, c.id LIMIT 1),
                 'version', cur.version, 'version_at', cur.created_at, 'version_hash', cur.content_hash,
                 'content', cur.content - 'marks' - 'verifications',
                 'treatments', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'outcome', x.outcome, 'finished_at', x.finished_at,
                                                 'performer', public.staff_name_at(x.tenant_id, public.treatment_performer_of(x.tenant_id, x.id), x.finished_at),
                                                 'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('version', n.version, 'kind', n.kind, 'body', n.body, 'reason', n.reason, 'signed_at', n.signed_at,
                                                               'signed_as', n.signed_as, 'content_hash', n.content_hash, 'signed_by', public.staff_name_at(n.tenant_id, n.signed_by, n.signed_at)) ORDER BY n.version)
                                                             FROM public.treatment_notes n WHERE n.tenant_id = x.tenant_id AND n.execution_id = x.id AND n.signed_at IS NOT NULL), '[]'::jsonb))
                                                 ORDER BY x.finished_at, x.id)
                                          FROM public.treatment_executions x
                                          JOIN public.plan_items pi ON pi.tenant_id = x.tenant_id AND pi.id = x.plan_item_id
                                          JOIN public.catalog_versions cv ON cv.tenant_id = pi.tenant_id AND cv.id = pi.catalog_version_id
                                         WHERE x.tenant_id = e.tenant_id AND x.visit_id = e.visit_id AND x.state = 'finished'), '[]'::jsonb),
                 'prescriptions', coalesce((SELECT jsonb_agg(jsonb_build_object('name', cv.name, 'quantity', i.quantity, 'signa', i.signa, 'external_use', i.external_use)
                                                    ORDER BY i.added_at, i.id)
                                             FROM public.prescriptions p
                                             JOIN public.prescription_items i ON i.tenant_id = p.tenant_id AND i.prescription_id = p.id AND i.removed_at IS NULL
                                             JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                                            WHERE p.tenant_id = e.tenant_id AND p.visit_id = e.visit_id AND p.state = 'signed'), '[]'::jsonb),
                 'addenda', public.record_addenda_json(e.tenant_id, e.id))
                 ORDER BY e.signed_at, e.id)
               FROM public.record_copy_scoped(q) e
               CROSS JOIN LATERAL public.record_current(e.tenant_id, e.id) cur
               JOIN public.visits v ON v.tenant_id = e.tenant_id AND v.id = e.visit_id
               JOIN public.branches b ON b.tenant_id = v.tenant_id AND b.id = v.branch_id), '[]'::jsonb));
END
$$;--> statement-breakpoint

-- record_addenda_json: body of 0169_rme_addendum.sql (line 276).
CREATE OR REPLACE FUNCTION public.record_addenda_json(p_tenant uuid, p_exam uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'seq', d.seq, 'body', d.body, 'reason', d.reason, 'content_hash', d.content_hash,
           'base_version_id', d.base_version_id, 'created_by', d.created_by, 'created_as', d.created_as, 'created_at', d.created_at,
           'author_name', public.staff_name_at(d.tenant_id, d.created_by, d.created_at)) ORDER BY d.seq), '[]'::jsonb)
    FROM public.record_addenda d WHERE d.tenant_id = p_tenant AND d.examination_id = p_exam
$$;--> statement-breakpoint

-- prescription_copy: body of 0593_one_clinic_name.sql (line 731).
CREATE OR REPLACE FUNCTION public.prescription_copy(p_dispensing uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.pharmacy_reader(ARRAY['pharmacist','doctor']);
  rx public.prescriptions;
  b public.branches;
  v_today date;
BEGIN
  SELECT r.* INTO rx FROM public.dispensings d
    JOIN public.prescription_items i ON i.tenant_id = d.tenant_id AND i.id = d.prescription_item_id
    JOIN public.prescriptions r ON r.tenant_id = i.tenant_id AND r.id = i.prescription_id
   WHERE d.tenant_id = a.tenant_id AND d.id = p_dispensing AND d.branch_id = a.branch_id;
  IF NOT FOUND OR rx.branch_id <> a.branch_id OR a.role = 'doctor' AND rx.prescriber_staff_id <> a.staff_id OR rx.signed_at IS NULL OR NOT public.pharmacy_readable(rx.tenant_id, rx.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = rx.tenant_id AND x.id = rx.branch_id;
  v_today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  PERFORM public.audit_append('clinical_read', 'prescription', rx.id, 'success', 'prescription_copied');
  RETURN jsonb_build_object('id', rx.id, 'state', rx.state, 'signed_at', rx.signed_at, 'printed_at', clock_timestamp(),
    'clinic', public.clinic_brand(rx.tenant_id), 'legal', public.clinic_legal_below(rx.tenant_id), 'branch', b.name, 'address', b.address, 'licence_number', b.licence_number, 'phone', b.whatsapp_number, 'role', a.role,
    'weight_kg', rx.weight_kg, 'age', (SELECT extract(year FROM age(public.stock_local_date(rx.tenant_id, rx.branch_id, coalesce(rx.signed_at, clock_timestamp())), pt.birth_date))::integer FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'sex', (SELECT pt.sex FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient_address', (SELECT pt.address FROM public.patients pt WHERE pt.tenant_id = rx.tenant_id AND pt.id = public.patient_canonical(rx.tenant_id, rx.patient_id)),
    'patient', public.pharmacy_patient_json(rx.tenant_id, rx.visit_id),
    'birth_date', (SELECT pt.birth_date FROM public.visits v JOIN public.patients pt ON pt.tenant_id = v.tenant_id AND pt.id = v.patient_id
                    WHERE v.tenant_id = rx.tenant_id AND v.id = rx.visit_id),
    'prescriber', public.staff_name_at(rx.tenant_id, rx.prescriber_staff_id, rx.signed_at),
    'prescriber_sip', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = rx.tenant_id AND c.staff_id = rx.prescriber_staff_id AND c.kind = 'sip'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'pharmacist', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'pharmacist_sipa', (SELECT c.number FROM public.staff_credentials c WHERE c.tenant_id = a.tenant_id AND a.role = 'pharmacist' AND c.staff_id = a.staff_id AND c.kind = 'sipa'
                          AND c.branch_id = rx.branch_id AND c.state = 'verified' AND c.valid_from <= v_today AND (c.expires_on IS NULL OR c.expires_on >= v_today)
                          ORDER BY c.valid_from DESC, c.id DESC LIMIT 1),
    'copies', coalesce((SELECT jsonb_agg(jsonb_build_object('purpose', c.purpose, 'at', c.at, 'by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = c.tenant_id AND s.id = c.by)) ORDER BY c.at DESC, c.id DESC)
                          FROM public.prescription_copies c WHERE c.tenant_id = rx.tenant_id AND c.prescription_id = rx.id), '[]'::jsonb),
    'items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'item', public.pharmacy_item_name(i.tenant_id, i.stock_item_id), 'signa', i.signa,
                                 'quantity', i.quantity, 'external_use', i.external_use, 'cosmetic', public.stock_item_cosmetic(i.tenant_id, i.stock_item_id), 'repeats', i.repeats, 'supply_days', i.supply_days,
                                 'handed_quantity', (SELECT coalesce(sum(d.quantity), 0) FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'),
                                 'handed', EXISTS (SELECT 1 FROM public.dispensings d WHERE d.tenant_id = i.tenant_id AND d.prescription_item_id = i.id AND d.state = 'handed'))
                                 ORDER BY i.added_at, i.id)
                         FROM public.prescription_items i WHERE i.tenant_id = rx.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL), '[]'::jsonb));
END
$function$;--> statement-breakpoint

-- letter_get: body of 0190_stock_clinical_fixes.sql (line 643).
CREATE OR REPLACE FUNCTION public.letter_get(p_letter uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  a record := public.letter_reader();
  l public.medical_letters;
BEGIN
  SELECT * INTO l FROM public.medical_letters x WHERE x.tenant_id = a.tenant_id AND x.id = p_letter;
  IF NOT FOUND OR l.branch_id IS DISTINCT FROM a.branch_id OR NOT public.exam_readable(l.tenant_id, l.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: letter not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'medical_letter', l.id, 'success', 'letter_viewed');
  RETURN public.letter_row(l) || jsonb_build_object(
    'author_name', public.staff_name_at(l.tenant_id, l.author_id, l.signed_at),
    'branch_name', (SELECT b.name FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id),
    'timezone', (SELECT b.timezone FROM public.branches b WHERE b.tenant_id = l.tenant_id AND b.id = l.branch_id), 'updated_at', l.updated_at,
    'own', l.author_id = a.staff_id AND a.role = 'doctor',
    'body', CASE WHEN l.state = 'draft' THEN l.body ELSE (public.letter_current(l.tenant_id, l.id)).body END,
    'correctable_direct', l.state = 'signed' AND clock_timestamp() <= l.signed_at + interval '48 hours',
    'pending_correction', EXISTS (SELECT 1 FROM public.medical_letter_corrections c WHERE c.tenant_id = l.tenant_id AND c.letter_id = l.id AND c.state = 'pending'),
    'versions', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'body', v.body, 'reason', v.reason,
                 'created_at', v.created_at, 'approved', v.approval_id IS NOT NULL) ORDER BY v.version DESC)
               FROM public.medical_letter_versions v WHERE v.tenant_id = l.tenant_id AND v.letter_id = l.id), '[]'::jsonb));
END
$function$;--> statement-breakpoint

-- po_facts: body of 0234_purchasing_rules.sql (line 1674).
CREATE OR REPLACE FUNCTION public.po_facts(p_po uuid) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_reader();
  po public.purchase_orders;
  b public.branches;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_money boolean;
BEGIN
  SELECT * INTO po FROM public.purchase_orders x WHERE x.tenant_id = a.tenant_id AND x.id = p_po;
  IF NOT FOUND OR NOT public.stock_readable(po.tenant_id, po.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: purchase order not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO b FROM public.branches x WHERE x.tenant_id = po.tenant_id AND x.id = po.branch_id;
  v_today := public.stock_local_date(po.tenant_id, po.branch_id, v_now);
  v_money := public.stock_cost_readable(po.tenant_id, po.branch_id);
  RETURN jsonb_build_object('version', public.po_version(po.tenant_id, po.id), 'medicine', public.po_medicine(po.tenant_id, po.id), 'rules_on', public.purchasing_rules_on(po.tenant_id, po.branch_id, v_now),
    'cash', public.supplier_cash(po.tenant_id, po.supplier_id), 'licensed', public.supplier_licensed(po.tenant_id, po.supplier_id, v_today),
    'sipa', CASE WHEN a.role = 'pharmacist' THEN public.pharmacist_sipa(a.tenant_id, a.staff_id, po.branch_id, v_today) END, 'own', po.created_by = a.staff_id,
    'signature', (SELECT jsonb_build_object('name', public.staff_name_at(s.tenant_id, s.signed_by, s.signed_at), 'sipa', s.sipa_number, 'at', s.signed_at, 'current', s.version = public.po_version(po.tenant_id, po.id))
                    FROM public.purchase_order_signatures s JOIN public.staff st ON st.tenant_id = s.tenant_id AND st.id = s.signed_by
                   WHERE s.tenant_id = po.tenant_id AND s.po_id = po.id ORDER BY (s.version = public.po_version(po.tenant_id, po.id)) DESC, s.signed_at DESC LIMIT 1),
    'draft', (SELECT jsonb_build_object('id', d.id, 'at', d.prepared_at) FROM public.goods_receipt_drafts d WHERE d.tenant_id = po.tenant_id AND d.po_id = po.id AND d.closed_at IS NULL),
    'week', CASE WHEN v_money THEN (SELECT jsonb_build_object('total', w.total + CASE WHEN po.state = 'draft' THEN public.po_total(po.tenant_id, po.id) ELSE 0 END,
                                             'entries', w.entries + CASE WHEN po.state = 'draft' THEN 1 ELSE 0 END)
                                      FROM public.supplier_week(po.tenant_id, po.branch_id, po.supplier_id, coalesce(po.sent_at, v_now)) w) END,
    'letterhead', public.purchasing_letterhead(po.tenant_id, po.branch_id), 'printed_by', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id),
    'supplier', (SELECT jsonb_build_object('name', s.name, 'address', s.address, 'phone', s.phone) FROM public.suppliers s WHERE s.tenant_id = po.tenant_id AND s.id = po.supplier_id));
END
$$;--> statement-breakpoint

-- consent_document: body of 0276_consent_photo_repairs.sql (line 220).
CREATE OR REPLACE FUNCTION public.consent_document(p_consent uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  k public.procedure_consents;
BEGIN
  SELECT * INTO k FROM public.procedure_consents x WHERE x.tenant_id = public.app_tenant_id() AND x.id = p_consent;
  IF NOT FOUND OR NOT public.consent_readable(k.tenant_id, k.branch_id) THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: consent not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('clinical_read', 'procedure_consent', k.id, 'success', 'consent_document_viewed');
  RETURN (SELECT jsonb_build_object('consent_id', k.id, 'visit_id', k.visit_id, 'version', k.version, 'state', k.state, 'refusal', k.refuse_reason IS NOT NULL, 'text', k.consent_text, 'content_hash', k.content_hash,
            'signer', k.signer, 'guardian_name', k.guardian_name, 'guardian_relation', k.guardian_relation, 'captured_at', k.captured_at, 'captured_as', k.captured_as,
            'captured_by_name', public.staff_name_at(k.tenant_id, k.captured_by, k.captured_at),
            'witness', coalesce(k.witnessed, false), 'explained_at', x.explained_at, 'explained_by_name', public.staff_name_at(k.tenant_id, x.explained_by, x.explained_at),
            'withdrawal', (SELECT jsonb_build_object('text', w.withdrawal_text, 'signature', encode(w.signature_png, 'base64'), 'unsigned_reason', w.unsigned_reason, 'recorded_at', w.recorded_at, 'recorded_as', w.recorded_as,
                             'recorded_by_name', public.staff_name_at(w.tenant_id, w.recorded_by, w.recorded_at))
                             FROM public.procedure_consent_withdrawals w WHERE w.tenant_id = k.tenant_id AND w.consent_id = k.id),
            'superseded_at', k.superseded_at, 'withdrawn_at', k.withdrawn_at, 'withdraw_reason', k.withdraw_reason,
            'patient', jsonb_build_object('name', p.full_name, 'mrn', p.mrn, 'birth_date', p.birth_date),
            'clinic', (SELECT x.legal_name FROM public.tenants x WHERE x.id = k.tenant_id), 'branch_name', b.name, 'timezone', b.timezone,
            'reader_name', (SELECT s.display_name FROM public.staff s WHERE s.tenant_id = k.tenant_id AND s.id = public.app_staff_id()))
            FROM public.patients p CROSS JOIN public.branches b
            LEFT JOIN public.procedure_explanations x ON x.tenant_id = k.tenant_id AND x.id = k.explanation_id
           WHERE p.tenant_id = k.tenant_id AND p.id = public.patient_canonical(k.tenant_id, k.patient_id) AND b.tenant_id = k.tenant_id AND b.id = k.branch_id);
END
$$;--> statement-breakpoint

-- Row 3: new sign-in e-mail, only through Pulihkan Akses.

ALTER TABLE public.account_recovery_grants ADD COLUMN old_email text;--> statement-breakpoint
ALTER TABLE public.account_recovery_grants ADD COLUMN new_email text;--> statement-breakpoint
ALTER TABLE public.account_recovery_grants ADD CONSTRAINT account_recovery_grants_email_check
  CHECK ((old_email IS NULL) = (new_email IS NULL) AND (new_email IS NULL OR new_email = lower(new_email) AND new_email <> old_email));--> statement-breakpoint
GRANT SELECT (old_email, new_email) ON public.account_recovery_grants TO clinic_app;--> statement-breakpoint

-- account_recovery_grants_guard: body of 0181_account_recovery.sql (line 55), keeping old_email and new_email immutable.
CREATE OR REPLACE FUNCTION public.account_recovery_grants_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'account recovery grants are never deleted' USING ERRCODE = '42501';
  END IF;
  IF OLD.state <> 'open' OR NEW.state = 'open'
     OR (NEW.id, NEW.tenant_id, NEW.staff_id, NEW.account_id, NEW.token_hash, NEW.identity_note, NEW.issued_by, NEW.issued_at, NEW.expires_at, NEW.old_email, NEW.new_email)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.staff_id, OLD.account_id, OLD.token_hash, OLD.identity_note, OLD.issued_by, OLD.issued_at, OLD.expires_at, OLD.old_email, OLD.new_email) THEN
    RAISE EXCEPTION 'an account recovery grant only closes once' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- account_recovery_issue (5-arg): body of 0575_staff_comes_back.sql (line 305) plus optional new sign-in e-mail.
CREATE FUNCTION public.account_recovery_issue(p_staff uuid, p_token_hash text, p_note text, p_minutes integer, p_new_email text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_account uuid;
  v_active boolean;
  v_actor_account uuid;
  v_new text := NULLIF(lower(btrim(p_new_email)), '');
  v_old_email text;
  v_id uuid;
  g public.account_recovery_grants;
BEGIN
  SELECT * INTO a FROM public.staff_admin_lock();
  IF a.role <> 'owner' THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: only the Owner approves an account recovery' USING ERRCODE = '42501';
  END IF;
  IF p_staff IS NULL OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$'
     OR length(btrim(coalesce(p_note, ''))) NOT BETWEEN 10 AND 300 OR p_minutes IS NULL OR p_minutes NOT BETWEEN 5 AND 60 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: invalid recovery request' USING ERRCODE = '22023';
  END IF;
  SELECT m.account_id, (m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
    INTO v_account, v_active
    FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE s.tenant_id = a.tenant_id AND s.id = p_staff
     AND (m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()) OR public.staff_return_open(a.tenant_id, p_staff));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: staff not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT m.account_id INTO v_actor_account
    FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE s.tenant_id = a.tenant_id AND s.id = a.staff_id;
  IF p_staff = a.staff_id OR v_account = v_actor_account THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: nobody recovers their own account' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = a.tenant_id AND r.staff_id = p_staff AND r.role = 'owner') THEN
    RAISE EXCEPTION 'ERR_RECOVERY_OWNER: an Owner account is recovered through the vendor' USING ERRCODE = '42501';
  END IF;
  IF NOT public.account_recovery_single_clinic(a.tenant_id, v_account) THEN
    RAISE EXCEPTION 'ERR_RECOVERY_SHARED_ACCOUNT: the account is used outside this clinic' USING ERRCODE = '42501';
  END IF;
  -- An open grant past its deadline no longer blocks a new one; one that still runs is answered before the new address is looked at.
  SELECT * INTO g FROM public.account_recovery_grants x WHERE x.account_id = v_account AND x.state = 'open' FOR UPDATE;
  IF FOUND AND NOT public.account_recovery_expire(g, a.staff_id) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: an open recovery link exists for this account' USING ERRCODE = '55000';
  END IF;
  IF v_new IS NOT NULL THEN
    IF length(v_new) > 254 OR v_new !~ '^[^@[:space:]]+@[^@[:space:]]+\.[a-z]{2,}$' THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: new_email' USING ERRCODE = '22023';
    END IF;
    IF NOT v_active THEN
      RAISE EXCEPTION 'ERR_FORBIDDEN: return_first' USING ERRCODE = '42501';
    END IF;
    SELECT u.email INTO v_old_email FROM public.auth_user u WHERE u.id = v_account;
    IF lower(v_old_email) = v_new THEN
      RAISE EXCEPTION 'ERR_INVALID_INPUT: same_email' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.auth_user u WHERE lower(u.email) = v_new) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: email_taken' USING ERRCODE = '55000';
    END IF;
  END IF;
  BEGIN
    INSERT INTO public.account_recovery_grants (tenant_id, staff_id, account_id, token_hash, identity_note, issued_by, issued_at, expires_at, old_email, new_email)
    VALUES (a.tenant_id, p_staff, v_account, p_token_hash, btrim(p_note), a.staff_id, clock_timestamp(),
            clock_timestamp() + make_interval(mins => p_minutes), v_old_email, v_new)
    RETURNING id INTO v_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: an open recovery link exists for this account' USING ERRCODE = '55000';
  END;
  PERFORM public.audit_append('settings_change', 'account_recovery', v_id, 'success', 'account_recovery_issued');
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by) VALUES
    (a.tenant_id, 'account_recovery_issued', NULL, p_staff, NULL, 'account_recovery', v_id, a.staff_id),
    (a.tenant_id, 'account_recovery_issued', 'owner', NULL, NULL, 'account_recovery', v_id, a.staff_id);
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_issue(uuid, text, text, integer, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_issue(uuid, text, text, integer, text) TO clinic_app;--> statement-breakpoint

-- The four-argument signature stays for the previous image and callers without a new e-mail.
CREATE OR REPLACE FUNCTION public.account_recovery_issue(p_staff uuid, p_token_hash text, p_note text, p_minutes integer) RETURNS uuid
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT public.account_recovery_issue(p_staff, p_token_hash, p_note, p_minutes, NULL)
$$;--> statement-breakpoint

-- account_recovery_lookup: body of 0181_account_recovery.sql (line 249); email is the address to sign in with afterwards.
CREATE OR REPLACE FUNCTION public.account_recovery_lookup(p_token_hash text)
RETURNS TABLE (account_id uuid, display_name text, clinic text, email text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is read outside a tenant context' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT g.account_id, s.display_name, t.legal_name, coalesce(g.new_email, u.email)
      FROM public.account_recovery_grants g
      JOIN public.staff s ON s.tenant_id = g.tenant_id AND s.id = g.staff_id
      JOIN public.tenants t ON t.id = g.tenant_id
      JOIN public.auth_user u ON u.id = g.account_id
     WHERE g.token_hash = p_token_hash AND g.state = 'open' AND g.expires_at > clock_timestamp();
END
$$;--> statement-breakpoint

-- account_recovery_use (3-arg): body of 0575_staff_comes_back.sql (line 361) plus target-email check and account_email_link_used audit.
CREATE FUNCTION public.account_recovery_use(p_token_hash text, p_account uuid, p_email text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_tenant uuid;
  g public.account_recovery_grants;
  v_role text;
  v_away boolean;
  v_cur_email text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_account IS NULL THEN
    RETURN false;
  END IF;
  -- staff_access before the grant row (the order every access change takes), then every check on the wall clock.
  SELECT x.tenant_id INTO v_tenant FROM public.account_recovery_grants x WHERE x.token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || v_tenant::text, 0));
  SELECT * INTO g FROM public.account_recovery_grants x WHERE x.token_hash = p_token_hash AND x.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND OR g.state <> 'open' OR g.account_id <> p_account THEN
    RETURN false;
  END IF;
  IF public.account_recovery_expire(g, NULL) THEN
    RETURN false;
  END IF;
  -- The issuer still holds Owner; the target is an active member holding no Owner role, of this clinic only.
  IF NOT EXISTS (SELECT 1 FROM public.staff s
                   JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                   JOIN public.staff_roles r ON r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'owner'
                  WHERE s.tenant_id = g.tenant_id AND s.id = g.issued_by
                    AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()))
     OR NOT EXISTS (SELECT 1 FROM public.staff s
                      JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                     WHERE s.tenant_id = g.tenant_id AND s.id = g.staff_id AND m.account_id = g.account_id
                       AND (m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()) OR public.staff_return_open(g.tenant_id, g.staff_id)))
     OR EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = g.tenant_id AND r.staff_id = g.staff_id AND r.role = 'owner')
     OR NOT public.account_recovery_single_clinic(g.tenant_id, g.account_id) THEN
    RETURN false;
  END IF;
  -- 0575: away, with an open return invitation: they cannot act here yet, so the use is audited in the name of the Owner who issued it.
  v_away := NOT EXISTS (SELECT 1 FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
                         WHERE s.tenant_id = g.tenant_id AND s.id = g.staff_id AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp()));
  -- A role it can act in: a tenant-wide role, or a branch role with a branch (audit_append needs one for Level 3).
  SELECT r.role INTO v_role FROM public.staff_roles r
   WHERE r.tenant_id = g.tenant_id AND r.staff_id = g.staff_id
     AND (r.role IN ('admin_pusat','finance','central_cs','marketing','purchasing','auditor')
          OR EXISTS (SELECT 1 FROM public.staff_branches b WHERE b.tenant_id = r.tenant_id AND b.staff_role_id = r.id))
   ORDER BY r.role LIMIT 1;
  IF v_role IS NULL AND NOT v_away THEN
    RETURN false; -- a member with no role cannot act, so cannot be audited acting; nothing to recover into
  END IF;
  SELECT u.email INTO v_cur_email FROM public.auth_user u WHERE u.id = g.account_id;
  IF NOT FOUND OR p_email IS DISTINCT FROM coalesce(g.new_email, v_cur_email) THEN
    RETURN false;
  END IF;
  IF g.new_email IS NOT NULL AND (
       g.old_email IS DISTINCT FROM v_cur_email
       OR v_away
       OR EXISTS (SELECT 1 FROM public.auth_user u WHERE lower(u.email) = g.new_email AND u.id <> g.account_id)) THEN
    RETURN false;
  END IF;
  UPDATE public.account_recovery_grants SET state = 'used', closed_at = clock_timestamp()
   WHERE tenant_id = g.tenant_id AND id = g.id;
  -- Audited as the account holder acting in one of its roles (as an invitation acceptance is).
  PERFORM public.account_recovery_audit(g.tenant_id, CASE WHEN v_away THEN g.issued_by ELSE g.staff_id END, CASE WHEN v_away THEN 'owner' ELSE v_role END, g.id, 'account_recovery_used');
  IF g.new_email IS NOT NULL THEN
    PERFORM public.account_recovery_audit(g.tenant_id, CASE WHEN v_away THEN g.issued_by ELSE g.staff_id END, CASE WHEN v_away THEN 'owner' ELSE v_role END, g.id, 'account_email_link_used');
  END IF;
  INSERT INTO public.notifications (tenant_id, type, recipient_role, recipient_staff_id, branch_id, subject_kind, subject_id, raised_by) VALUES
    (g.tenant_id, 'account_recovery_used', NULL, g.staff_id, NULL, 'account_recovery', g.id, NULL),
    (g.tenant_id, 'account_recovery_used', 'owner', NULL, NULL, 'account_recovery', g.id, NULL);
  RETURN true;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.account_recovery_use(text, uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.account_recovery_use(text, uuid, text) TO clinic_app;--> statement-breakpoint

-- The two-argument signature stays for the former app version: refuses grants that carry a new_email.
CREATE OR REPLACE FUNCTION public.account_recovery_use(p_token_hash text, p_account uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_new text;
  v_email text;
BEGIN
  IF public.app_tenant_id() IS NOT NULL THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: the recovery link is used outside a tenant context' USING ERRCODE = '42501';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' OR p_account IS NULL THEN
    RETURN false;
  END IF;
  SELECT g.new_email INTO v_new FROM public.account_recovery_grants g WHERE g.token_hash = p_token_hash;
  IF NOT FOUND OR v_new IS NOT NULL THEN
    RETURN false;
  END IF;
  SELECT u.email INTO v_email FROM public.auth_user u WHERE u.id = p_account;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  RETURN public.account_recovery_use(p_token_hash, p_account, v_email);
END
$$;
