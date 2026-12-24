-- 0360_one_unpaid_package: d-front
-- Two people (or two tabs) at the front desk each issued the bill of the package the patient chose with the BC: two bills of Rp2.750.000 and "Sesi
-- tersisa 10" for one choice (walk of 24 December). While a bill for the same package of the same person has no payment at all, a second one is refused:
-- pay the first, or void it. A package that is being paid in instalments does not stop another sale.
-- packages_guard (fires first, by name) holds the tenant's lock, so the second of two simultaneous sales sees the first. Expand only.
-- REVIEW_REQUIRED (R3, money).
CREATE FUNCTION public.packages_one_unpaid() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.invoice_line_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.packages p JOIN public.invoices i ON i.tenant_id = p.tenant_id AND i.id = p.invoice_id
     WHERE p.tenant_id = NEW.tenant_id AND p.item_id = NEW.item_id AND p.state = 'active' AND i.state = 'issued'
       AND public.patient_canonical(p.tenant_id, p.patient_id) = public.patient_canonical(NEW.tenant_id, NEW.patient_id)
       AND public.kasir_line_paid(p.tenant_id, p.invoice_line_id) = 0
  ) THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: package_unpaid_twin' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.packages_one_unpaid() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER packages_one_unpaid BEFORE INSERT ON public.packages FOR EACH ROW EXECUTE FUNCTION public.packages_one_unpaid();
