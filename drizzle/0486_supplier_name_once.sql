-- 0486_supplier_name_once: p-purchase
-- A supplier is written once: names are compared without regard to capitals and repeated spaces (AGY A2-F1). suppliers_name_key saw only the
-- capitals and the outer spaces, so "pt   prima" stood beside "PT Prima", with its own orders and debt. Checked here and not by a new unique
-- index: a clinic may already hold such a pair, and nobody's data is merged or renamed. A name that is saved is stored with single spaces.
-- supplier_save: 0083, plus the name in one form, the lock and the comparison. An old pair stays usable: each of the two can be changed
-- or switched off under its own name; only a name that is new to the supplier is refused.
CREATE OR REPLACE FUNCTION public.supplier_save(p_supplier uuid, p jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.stock_actor(ARRAY['purchasing','admin_pusat','owner'], 'configuration', NULL);
  c_space constant text := '[[:space:]\u00a0]+';
  v_id uuid;
  v_terms integer;
  v_name text;
  v_old text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
     OR p - 'name' - 'npwp' - 'contact_name' - 'phone' - 'email' - 'address' - 'payment_terms_days' - 'active' <> '{}'::jsonb
     OR jsonb_typeof(p -> 'name') IS DISTINCT FROM 'string'
     OR p ? 'active' AND jsonb_typeof(p -> 'active') <> 'boolean'
     OR p ? 'payment_terms_days' AND (jsonb_typeof(p -> 'payment_terms_days') <> 'number' OR (p ->> 'payment_terms_days') !~ '^[0-9]{1,3}$') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END IF;
  v_terms := coalesce((p ->> 'payment_terms_days')::integer, 30);
  v_name := btrim(regexp_replace(p ->> 'name', c_space, ' ', 'g'));
  PERFORM pg_advisory_xact_lock(hashtextextended('supplier_names:' || a.tenant_id::text, 0)); -- two people add the same supplier at once
  IF p_supplier IS NOT NULL THEN
    SELECT s.name INTO v_old FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id = p_supplier FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'ERR_NOT_FOUND: supplier not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.suppliers s WHERE s.tenant_id = a.tenant_id AND s.id IS DISTINCT FROM p_supplier
              AND lower(btrim(regexp_replace(s.name, c_space, ' ', 'g'))) = lower(v_name)) THEN
    IF v_old IS NULL OR lower(btrim(regexp_replace(v_old, c_space, ' ', 'g'))) <> lower(v_name) THEN
      RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_name' USING ERRCODE = '55000';
    END IF;
    v_name := v_old; -- one of an old pair: it keeps its name as it was written
  END IF;
  BEGIN
    IF p_supplier IS NULL THEN
      INSERT INTO public.suppliers (tenant_id, name, npwp, contact_name, phone, email, address, payment_terms_days, active, created_by, updated_by)
      VALUES (a.tenant_id, v_name, NULLIF(btrim(p ->> 'npwp'), ''), NULLIF(btrim(p ->> 'contact_name'), ''), NULLIF(btrim(p ->> 'phone'), ''),
              NULLIF(lower(btrim(p ->> 'email')), ''), NULLIF(btrim(p ->> 'address'), ''), v_terms, coalesce((p ->> 'active')::boolean, true), a.staff_id, a.staff_id)
      RETURNING id INTO v_id;
    ELSE
      UPDATE public.suppliers SET name = v_name, npwp = NULLIF(btrim(p ->> 'npwp'), ''), contact_name = NULLIF(btrim(p ->> 'contact_name'), ''),
             phone = NULLIF(btrim(p ->> 'phone'), ''), email = NULLIF(lower(btrim(p ->> 'email')), ''), address = NULLIF(btrim(p ->> 'address'), ''),
             payment_terms_days = v_terms, active = coalesce((p ->> 'active')::boolean, active), updated_by = a.staff_id, updated_at = clock_timestamp()
       WHERE tenant_id = a.tenant_id AND id = p_supplier
      RETURNING id INTO v_id;
    END IF;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: duplicate_name' USING ERRCODE = '55000';
            WHEN check_violation THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: supplier' USING ERRCODE = '22023';
  END;
  PERFORM public.audit_append('settings_change', 'supplier', v_id, 'success', CASE WHEN p_supplier IS NULL THEN 'supplier_created' ELSE 'supplier_updated' END);
  RETURN v_id;
END
$$;
