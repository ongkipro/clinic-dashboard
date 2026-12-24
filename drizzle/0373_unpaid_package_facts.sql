-- 0373_unpaid_package_facts: d-front
-- visit_arrival_facts (0229): Antrean and Hari Ini said "Paket aktif" beside a patient whose package has no payment yet, though none of its sessions can be
-- reserved. Such a package is not named any more.
-- packages_one_unpaid (0360): a package sold for Rp0 (a full discount) has nothing to pay, so it never stops the next sale.
-- Expand only. REVIEW_REQUIRED (R3, money).
CREATE OR REPLACE FUNCTION public.visit_arrival_facts(p_branch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record;
  b public.branches;
  today date;
BEGIN
  SELECT * INTO a FROM public.approval_actor();
  IF NOT a.role = ANY (ARRAY['owner','admin_pusat','manager','fo_cashier']) THEN
    RAISE EXCEPTION 'ERR_FORBIDDEN: role may not read Hari Ini' USING ERRCODE = '42501';
  END IF;
  b := public.booking_branch(a.tenant_id, a.staff_id, a.role, coalesce(p_branch, a.branch_id));
  today := (clock_timestamp() AT TIME ZONE b.timezone)::date;
  RETURN (
    WITH v AS (
      SELECT x.id, public.patient_canonical(x.tenant_id, x.patient_id) AS patient_id, x.purpose, x.closed_at, cv.name AS service
        FROM public.visits x
        LEFT JOIN public.appointments ap ON ap.tenant_id = x.tenant_id AND ap.id = x.appointment_id
        LEFT JOIN public.catalog_versions cv ON cv.tenant_id = ap.tenant_id AND cv.id = ap.catalog_version_id
       WHERE x.tenant_id = a.tenant_id AND x.branch_id = b.id AND (x.closed_at IS NULL OR (x.closed_at AT TIME ZONE b.timezone)::date = today)),
    p AS (
      SELECT v.patient_id AS id FROM v
      UNION
      SELECT public.patient_canonical(ap.tenant_id, ap.patient_id) FROM public.appointments ap
       WHERE ap.tenant_id = a.tenant_id AND ap.branch_id = b.id AND ap.state IN ('booked','confirmed') AND (ap.starts_at AT TIME ZONE b.timezone)::date = today)
    SELECT jsonb_build_object(
      'visits', coalesce((SELECT jsonb_agg(jsonb_build_object('id', v.id, 'patient_id', v.patient_id, 'purpose', v.purpose, 'service', v.service,
                 'served_at', public.visit_served_at(a.tenant_id, v.id),
                 'package', CASE
                   WHEN v.closed_at IS NOT NULL THEN NULL
                   WHEN EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = a.tenant_id AND s.reserved_visit_id = v.id AND s.state = 'reserved') THEN 'reserved'
                   WHEN EXISTS (SELECT 1 FROM public.packages pk
                                 WHERE pk.tenant_id = a.tenant_id AND pk.state = 'active' AND public.package_ends_at(pk) > clock_timestamp()
                                   AND (public.package_paid(pk) > 0 OR pk.price = 0)
                                   AND (pk.patient_id = ANY (public.patient_cluster(a.tenant_id, v.patient_id))
                                        OR pk.id IN (SELECT bn.package_id FROM public.package_beneficiaries bn
                                                      WHERE bn.tenant_id = a.tenant_id AND bn.patient_id = ANY (public.patient_cluster(a.tenant_id, v.patient_id)) AND bn.removed_at IS NULL)
                                           AND public.package_beneficiary_active(a.tenant_id, pk.id, v.patient_id))
                                   AND EXISTS (SELECT 1 FROM public.package_sessions s WHERE s.tenant_id = pk.tenant_id AND s.package_id = pk.id AND s.state = 'available')) THEN 'active'
                 END)) FROM v), '[]'::jsonb),
      'patients', coalesce((SELECT jsonb_agg(jsonb_build_object('id', pt.id, 'identity_type', pt.identity_type, 'occupation', pt.occupation,
                 'religion', CASE WHEN pt.religion = 'belum_diisi' THEN pt.religion ELSE '' END,
                 'education', CASE WHEN pt.education = 'belum_diisi' THEN pt.education ELSE '' END,
                 'marital_status', CASE WHEN pt.marital_status = 'belum_diisi' THEN pt.marital_status ELSE '' END))
            FROM p JOIN public.patients pt ON pt.tenant_id = a.tenant_id AND pt.id = p.id), '[]'::jsonb)));
END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.packages_one_unpaid() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.invoice_line_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.packages p JOIN public.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
      JOIN public.invoice_lines l ON l.tenant_id = p.tenant_id AND l.id = p.invoice_line_id AND l.line_total - l.cancelled_amount > 0
     WHERE p.tenant_id = NEW.tenant_id AND p.item_id = NEW.item_id AND p.state = 'active' AND i.state = 'issued'
       AND public.patient_canonical(p.tenant_id, p.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
       AND public.kasir_line_paid(p.tenant_id, p.invoice_line_id) = 0
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_unpaid_twin' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
