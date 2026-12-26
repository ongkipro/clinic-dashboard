-- 0351_counter_sale_number: d-start (check). Expand-only: one function, no table, no row changed.
-- Two sales without a patient stood at the pharmacist under one name ("Penjualan langsung"), so nobody could tell whose product was whose.
-- pharmacy_dispensing_patient: 0087 body; a sale without a patient carries its bill number, the one on the customer's receipt.
CREATE OR REPLACE FUNCTION public.pharmacy_dispensing_patient(d public.dispensings) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT CASE WHEN d.visit_id IS NOT NULL THEN public.pharmacy_patient_json(d.tenant_id, d.visit_id)
    ELSE coalesce(
      (SELECT jsonb_build_object('visit_id', d.invoice_line_id, 'patient_id', pt.id, 'name', pt.full_name, 'mrn', pt.mrn, 'checked_in_at', d.queued_at,
                                 'payment', CASE WHEN public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN 'in_progress' ELSE 'done' END)
         FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
         JOIN public.patients pt ON pt.tenant_id = i.tenant_id AND pt.id = public.patient_canonical(i.tenant_id, i.patient_id)
        WHERE l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id),
      (SELECT jsonb_build_object('visit_id', d.invoice_line_id, 'patient_id', NULL, 'name', concat_ws(' ', 'Penjualan langsung', i.number), 'mrn', NULL, 'checked_in_at', d.queued_at,
                                 'payment', CASE WHEN public.kasir_outstanding(i.tenant_id, i.id) > 0 THEN 'in_progress' ELSE 'done' END)
         FROM public.invoice_lines l JOIN public.invoices i ON i.tenant_id = l.tenant_id AND i.id = l.invoice_id
        WHERE l.tenant_id = d.tenant_id AND l.id = d.invoice_line_id)) END
$$;
