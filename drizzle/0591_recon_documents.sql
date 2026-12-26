-- 0591_recon_documents: rbooks
-- AU-money-27: Rekonsiliasi names a document by its number (the bill, the receipt), not by its id. The rows are those of recon_report; the name comes
-- from ledger_document (0569), which the journal already shows to the same readers. Own clinic only; a document it does not find stays out of the answer.
-- Expand only: a new reader for owner, finance and auditor.

CREATE FUNCTION public.recon_documents(p_refs jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $$
DECLARE
  a record := public.ledger_actor(ARRAY['owner','finance','auditor']);
BEGIN
  IF p_refs IS NULL OR jsonb_typeof(p_refs) <> 'array' OR jsonb_array_length(p_refs) > 500 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: refs' USING ERRCODE = '22023';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('kind', d.kind, 'id', d.id, 'document', d.document)) FROM (
    SELECT DISTINCT r.kind, r.id, CASE r.kind
             WHEN 'consultation_fee' THEN (SELECT public.ledger_document(a.tenant_id, 'invoice_line', f.fee_line_id) FROM public.consultation_fees f WHERE f.tenant_id = a.tenant_id AND f.id = r.id)
             WHEN 'package_session_reversed' THEN public.ledger_document(a.tenant_id, 'package_session', r.id)
             ELSE public.ledger_document(a.tenant_id, r.kind, r.id) END AS document
      FROM jsonb_to_recordset(p_refs) AS r(kind text, id uuid)
     WHERE r.kind IN ('refund','booking_deposit','treatment_execution','package_session','package_session_reversed','dispensing','consultation_fee','receivable','write_off')) d
   WHERE d.document IS NOT NULL), '[]'::jsonb);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.recon_documents(jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.recon_documents(jsonb) TO clinic_app;
