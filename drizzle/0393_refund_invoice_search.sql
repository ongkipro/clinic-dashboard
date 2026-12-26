-- 0393_refund_invoice_search: f-money
-- Ajukan Refund listed the 30 newest bills and nothing older could be reached. refund_invoice_search is refund_invoice_picks (0095) with a search
-- (bill number, name, No. RM), the bill's day and its branch. refund_invoice_picks stays for the running version. The auditor reads masked names, so
-- that role cannot search by one. The bills are narrowed before the payments of their lines are added up.
CREATE FUNCTION public.refund_invoice_search(p_query text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.kasir_reader(NULL);
  v_q text := nullif(lower(btrim(p_query)), '');
BEGIN
  IF char_length(v_q) > 100 THEN RAISE EXCEPTION 'ERR_INVALID_INPUT: query' USING ERRCODE = '22023'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'total', x.total, 'patient', x.patient, 'issued_at', x.issued_at, 'branch', x.branch) ORDER BY x.issued_at DESC, x.id)
    FROM (SELECT i.id, i.number, i.issued_at, b.name AS branch, sum(l.line_total) AS total, public.kasir_patient_json(i.tenant_id, i.patient_id, a.role = 'auditor') AS patient
            FROM public.invoices i JOIN public.invoice_lines l ON l.tenant_id = i.tenant_id AND l.invoice_id = i.id
            JOIN public.branches b ON b.tenant_id = i.tenant_id AND b.id = i.branch_id
            JOIN public.patients pt ON pt.tenant_id = i.tenant_id AND pt.id = i.patient_id
           WHERE i.tenant_id = a.tenant_id AND i.state = 'issued' AND NOT i.consultation AND (a.branch_id IS NULL OR i.branch_id = a.branch_id)
             AND (v_q IS NULL OR strpos(lower(i.number), v_q) > 0 OR strpos(lower(pt.mrn), v_q) > 0 OR (a.role <> 'auditor' AND strpos(lower(pt.full_name), v_q) > 0))
           GROUP BY i.id, i.number, i.issued_at, i.tenant_id, i.patient_id, b.name
          HAVING sum(greatest(0, public.kasir_line_paid(i.tenant_id, l.id) - l.moved_to_balance - public.refund_reserved(i.tenant_id, l.id))) > 0
           ORDER BY i.issued_at DESC, i.id LIMIT 31) x), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.refund_invoice_search(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.refund_invoice_search(text) TO clinic_app;
