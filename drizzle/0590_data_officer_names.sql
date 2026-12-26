-- 0590_data_officer_names: r-room (AU-clinical-14)
-- Who hands the copy of a record to the patient, by name, for the branch that prepares it: the people with the duty "Pelindungan data" (the same rule as
-- privacy_officer()), and the owner while nobody holds it. Names only; asked by the roles of record_copy_task_list.
CREATE FUNCTION public.data_officer_names() RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.record_copy_actor();
  v text[];
BEGIN
  SELECT array_agg(s.display_name ORDER BY s.display_name) INTO v
    FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
   WHERE s.tenant_id = a.tenant_id AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
     AND EXISTS (SELECT 1 FROM public.staff_duties d WHERE d.tenant_id = s.tenant_id AND d.staff_id = s.id AND d.duty = 'data_protection' AND d.ended_at IS NULL)
     AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'admin_pusat');
  IF v IS NULL THEN
    SELECT array_agg(s.display_name ORDER BY s.display_name) INTO v
      FROM public.staff s JOIN public.memberships m ON m.tenant_id = s.tenant_id AND m.id = s.membership_id
     WHERE s.tenant_id = a.tenant_id AND m.effective_from <= clock_timestamp() AND (m.effective_to IS NULL OR m.effective_to > clock_timestamp())
       AND EXISTS (SELECT 1 FROM public.staff_roles r WHERE r.tenant_id = s.tenant_id AND r.staff_id = s.id AND r.role = 'owner');
  END IF;
  RETURN coalesce(v, '{}');
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.data_officer_names() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.data_officer_names() TO clinic_app;
