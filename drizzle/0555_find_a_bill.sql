-- 0555_find_a_bill: q-money (AU-money-2)
-- A patient comes back for a receipt, an exchange or a wrong method, and the desk could only open bills that still owe something or were made in the last two days.
-- New: kasir_invoice_search, the issued and voided bills of the reader's branch (all branches for owner, finance and auditor), by the patient's name, No. RM, bill or
-- receipt number, or every one of one patient. Changed: patient_search_invoice (on 0202) also takes a receipt number and names the bill or receipt the reader may open.
-- Expand only. Rollback: drop kasir_invoice_search and put the body of 0202 back.

-- p_patient: the profile asks for one patient, with the numbers merged into it. At most 31 rows: a page shows 30 and knows that there are more.
CREATE FUNCTION public.kasir_invoice_search(p_query text, p_patient uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  q text := lower(btrim(coalesce(p_query, '')));
  v_people uuid[]; -- of the name or No. RM; a bill keeps the patient it was made for, so a merged number counts with the one that stayed
BEGIN
  IF p_patient IS NULL AND char_length(q) NOT BETWEEN 2 AND 80 OR p_patient IS NOT NULL AND q <> '' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023';
  END IF;
  IF p_patient IS NOT NULL THEN
    v_people := public.patient_cluster(a.tenant_id, public.patient_canonical(a.tenant_id, p_patient));
  ELSIF a.role <> 'auditor' THEN -- the auditor reads masked: numbers only
    v_people := ARRAY(SELECT pt.id FROM public.patients pt WHERE pt.tenant_id = a.tenant_id AND (strpos(lower(pt.full_name), q) > 0 OR strpos(lower(pt.mrn), q) > 0));
    v_people := v_people || ARRAY(SELECT m.merged_id FROM public.patient_merges m WHERE m.tenant_id = a.tenant_id AND m.undone_at IS NULL AND m.survivor_id = ANY (v_people));
  END IF;
  RETURN coalesce((SELECT jsonb_agg(public.kasir_invoice_row(i, a.role = 'auditor') || jsonb_build_object('branch', (SELECT b.name FROM public.branches b WHERE b.tenant_id = i.tenant_id AND b.id = i.branch_id))
                                    ORDER BY i.issued_at DESC, i.id)
    FROM (SELECT x.* FROM public.invoices x
           WHERE x.tenant_id = a.tenant_id AND (a.branch_id IS NULL OR x.branch_id = a.branch_id) AND x.state IN ('issued','void')
             AND (x.patient_id = ANY (v_people)
                  OR p_patient IS NULL AND (strpos(lower(x.number), q) > 0
                       OR x.id IN (SELECT r.invoice_id FROM public.receipts r WHERE r.tenant_id = a.tenant_id AND r.invoice_id IS NOT NULL AND strpos(lower(r.number), q) > 0)))
           ORDER BY x.issued_at DESC, x.id LIMIT 31) i), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.kasir_invoice_search(text, uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.kasir_invoice_search(text, uuid) TO clinic_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.patient_search_invoice(p_number text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  v_now timestamptz;
  q text := upper(btrim(coalesce(p_number, '')));
  f record; -- the bill or the receipt of that number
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
  SELECT * INTO f FROM (
    SELECT 'invoice' AS kind, i.id, i.branch_id, i.number, i.patient_id, (public.kasir_invoice_row(i, false) ->> 'total')::bigint AS total FROM public.invoices i WHERE i.tenant_id = a.tenant_id AND i.number = q
    UNION ALL
    SELECT 'receipt', r.id, r.branch_id, r.number,
           coalesce((SELECT i.patient_id FROM public.invoices i WHERE i.tenant_id = r.tenant_id AND i.id = r.invoice_id),
                    (SELECT u.patient_id FROM public.balance_top_ups u WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id),
                    (SELECT u.patient_id FROM public.booking_deposits u WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id),
                    (SELECT rc.patient_id FROM public.receivable_collections u JOIN public.receivables rc ON rc.tenant_id = u.tenant_id AND rc.id = u.receivable_id
                      WHERE u.tenant_id = r.tenant_id AND u.receipt_id = r.id LIMIT 1)), r.total
      FROM public.receipts r WHERE r.tenant_id = a.tenant_id AND r.number = q) x
   WHERE public.patient_search_visit_visible(a.tenant_id, a.staff_id, a.role, x.branch_id) LIMIT 1;
  RETURN jsonb_strip_nulls(jsonb_build_object('ok', true,
    -- who may open it: kasir_reader's own rule. A counter sale has no patient, so the number stands on its own.
    'bill', CASE WHEN f.id IS NOT NULL AND (a.role IN ('owner','finance') OR a.role IN ('manager','fo_cashier') AND f.branch_id = a.branch_id)
                 THEN jsonb_build_object('kind', f.kind, 'id', f.id, 'number', f.number, 'total', f.total) END,
    'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', p.id, 'mrn', p.mrn, 'full_name', p.full_name, 'birth_year', extract(year from p.birth_date)::int,
             'masked_phone', (SELECT left(c.value, 3) || repeat('•', greatest(length(c.value) - 7, 0)) || right(c.value, 4)
                                FROM public.contact_points c WHERE c.tenant_id = p.tenant_id AND c.patient_id = p.id AND c.kind = 'phone' AND c.is_primary),
             'registered_branch', rb.name, 'invoice', f.number,
             'invoice_total', CASE WHEN a.role IN ('owner','manager','fo_cashier','finance') THEN f.total END))
      FROM public.patients p JOIN public.branches rb ON rb.tenant_id = p.tenant_id AND rb.id = p.registered_branch_id
     WHERE p.tenant_id = a.tenant_id AND p.id = public.patient_canonical(a.tenant_id, f.patient_id)), '[]'::jsonb)));
END
$$;
