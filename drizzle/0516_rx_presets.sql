-- 0516_rx_presets: wclini (CW-9, PR-18). Expand only; no prescription is rewritten and nothing is signed here.
-- Paket Resep: the lines of an own prescription under a name (rx_presets), of the doctor who made it, and of the clinic when that doctor shares it. "Pakai paket" and
-- "Pakai resep lalu" fill the DRAFT of the reader's own prescription (prescription_fill): each line goes through prescription_item_add, so every rule of a typed line holds.
-- Left out and named: no longer in the catalogue or without stock item, a special item, a product whose name holds a recorded allergy, one that stands in the draft already.
-- Repeats are never carried over: the doctor gives them again, line by line. No patient, weight or diagnosis is in a package.
-- Rollback: the older image ignores the table; the drafts are ordinary prescriptions.--> statement-breakpoint
CREATE FUNCTION public.rx_presets_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR TG_OP = 'UPDATE' AND OLD.removed_at IS NULL AND to_jsonb(NEW) - 'removed_at' - 'shared' = to_jsonb(OLD) - 'removed_at' - 'shared' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'rx_presets: a package is made, shared and taken away, never altered' USING ERRCODE = '55000';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_presets_guard() FROM PUBLIC;--> statement-breakpoint
CREATE TABLE public.rx_presets (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v7() NOT NULL,
  tenant_id uuid NOT NULL,
  name text NOT NULL,
  lines jsonb NOT NULL,
  shared boolean DEFAULT false NOT NULL,
  created_by uuid NOT NULL,
  created_as text NOT NULL,
  created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  removed_at timestamp with time zone,
  CONSTRAINT rx_presets_tenant_id_id_key UNIQUE (tenant_id, id),
  CONSTRAINT rx_presets_tenant_fk FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE restrict,
  CONSTRAINT rx_presets_by_fk FOREIGN KEY (tenant_id, created_by) REFERENCES public.staff(tenant_id, id) ON DELETE restrict,
  CONSTRAINT rx_presets_check CHECK (created_as = 'doctor' AND length(btrim(name)) BETWEEN 3 AND 80 AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 40)
);--> statement-breakpoint
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics) VALUES ('public.rx_presets', 'tenant-shared', 'pharmacy', '{}', 'rx_preset_save (src/modules/pharmacy/presets)', 'no branch: its maker, and the doctors of the clinic when shared');--> statement-breakpoint
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.rx_presets', 'never');--> statement-breakpoint
ALTER TABLE public.rx_presets ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TRIGGER rx_presets_guard BEFORE INSERT OR UPDATE OR DELETE ON public.rx_presets FOR EACH ROW EXECUTE FUNCTION public.rx_presets_guard();--> statement-breakpoint
ALTER TABLE public.rx_presets ENABLE ALWAYS TRIGGER rx_presets_guard;--> statement-breakpoint
CREATE TRIGGER rx_presets_no_truncate BEFORE TRUNCATE ON public.rx_presets FOR EACH STATEMENT EXECUTE FUNCTION public.domain_events_immutable();--> statement-breakpoint
ALTER TABLE public.rx_presets ENABLE ALWAYS TRIGGER rx_presets_no_truncate;--> statement-breakpoint
CREATE UNIQUE INDEX rx_presets_name_key ON public.rx_presets USING btree (tenant_id, created_by, lower(btrim(name))) WHERE removed_at IS NULL;--> statement-breakpoint
-- The recorded allergies of a patient whose words stand in a product's name; the same words as allergiesInName (pemeriksaan/labels.ts). By name only: no answer means "safe".
CREATE FUNCTION public.rx_allergy_in_name(p_tenant uuid, p_patient uuid, p_name text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(public.exam_cautions(p_tenant, p_patient)) c CROSS JOIN LATERAL regexp_split_to_table(lower(c ->> 'value'), '[^a-z0-9]+') w
    WHERE NOT public.allergy_names_none(c ->> 'value') AND length(w) >= 4
      AND w NOT IN ('alergi','obat','krim','cream','salep','tablet','kapsul','serum','golongan','antibiotik','terhadap','pernah','setelah','dengan','kulit','gatal','ruam','bengkak')
      AND w IN (SELECT n FROM regexp_split_to_table(lower(p_name), '[^a-z0-9]+') n))
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_allergy_in_name(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint
-- The lines of a prescription as a package keeps them: the product, not its version; no repeats, no KFA code.
CREATE FUNCTION public.rx_lines(p_tenant uuid, p_rx uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('item_id', cv.item_id, 'name', cv.name, 'quantity', trim_scale(i.quantity)::text, 'signa', i.signa, 'external_use', i.external_use, 'supply_days', i.supply_days)) ORDER BY i.added_at, i.id), '[]'::jsonb)
    FROM public.prescription_items i JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
   WHERE i.tenant_id = p_tenant AND i.prescription_id = p_rx AND i.removed_at IS NULL
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_lines(uuid, uuid) FROM PUBLIC;--> statement-breakpoint
CREATE FUNCTION public.rx_preset_save(p_rx uuid, p_name text, p_shared boolean) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  v_lines jsonb;
  v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_name, ''))) NOT BETWEEN 3 AND 80 OR p_shared IS NULL THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: preset_name' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.prescriptions x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_rx AND x.prescriber_staff_id = a.staff_id;
  IF NOT FOUND THEN -- another doctor's too: a package is made from an own prescription
    RAISE EXCEPTION 'ERR_NOT_FOUND: prescription not found' USING ERRCODE = 'P0002';
  END IF;
  v_lines := public.rx_lines(a.tenant_id, p_rx);
  IF jsonb_array_length(v_lines) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: preset_empty' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.rx_presets (tenant_id, name, lines, shared, created_by, created_as) VALUES (a.tenant_id, btrim(p_name), v_lines, p_shared, a.staff_id, 'doctor')
  ON CONFLICT (tenant_id, created_by, lower(btrim(name))) WHERE removed_at IS NULL DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ERR_VERSION_CONFLICT: preset_name_taken' USING ERRCODE = '55000';
  END IF;
  PERFORM public.audit_append('settings_change', 'rx_preset', v_id, 'success', 'rx_preset_saved');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_preset_save(uuid, text, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.rx_preset_save(uuid, text, boolean) TO clinic_app;--> statement-breakpoint
-- Share, stop sharing, take away: its maker only.
CREATE FUNCTION public.rx_preset_change(p_preset uuid, p_what text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
BEGIN
  IF p_what IS NULL OR p_what NOT IN ('share','unshare','remove') THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: preset' USING ERRCODE = '22023';
  END IF;
  UPDATE public.rx_presets x SET shared = CASE p_what WHEN 'share' THEN true WHEN 'unshare' THEN false ELSE x.shared END, removed_at = CASE WHEN p_what = 'remove' THEN clock_timestamp() END
   WHERE x.tenant_id = a.tenant_id AND x.id = p_preset AND x.created_by = a.staff_id AND x.removed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.audit_append('settings_change', 'rx_preset', p_preset, 'success', 'rx_preset_' || CASE p_what WHEN 'share' THEN 'shared' WHEN 'unshare' THEN 'unshared' ELSE 'removed' END);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_preset_change(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.rx_preset_change(uuid, text) TO clinic_app;--> statement-breakpoint
CREATE FUNCTION public.rx_last(v public.visits) RETURNS uuid
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT r.id FROM public.prescriptions r WHERE r.tenant_id = v.tenant_id AND r.visit_id <> v.id AND r.state = 'signed'
     AND r.patient_id = ANY (public.patient_cluster(v.tenant_id, public.patient_canonical(v.tenant_id, v.patient_id)))
     AND EXISTS (SELECT 1 FROM public.prescription_items i WHERE i.tenant_id = r.tenant_id AND i.prescription_id = r.id AND i.removed_at IS NULL)
   ORDER BY r.signed_at DESC, r.id DESC LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_last(public.visits) FROM PUBLIC;--> statement-breakpoint
-- For the examining doctor at a visit: own and shared packages, and the last signed prescription of this patient before this visit (any doctor, any branch: what she got last).
CREATE FUNCTION public.rx_presets_list(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  v public.visits;
  v_last jsonb;
BEGIN
  SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.branch_id = a.branch_id AND x.id = p_visit;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: visit not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT jsonb_build_object('id', r.id, 'on', r.signed_at, 'by', s.display_name, 'lines', public.rx_lines(r.tenant_id, r.id)) INTO v_last
    FROM public.prescriptions r JOIN public.staff s ON s.tenant_id = r.tenant_id AND s.id = r.prescriber_staff_id
   WHERE r.tenant_id = a.tenant_id AND r.id = public.rx_last(v);
  IF v_last IS NOT NULL THEN
    PERFORM public.audit_append('clinical_read', 'prescription', (v_last ->> 'id')::uuid, 'success', 'last_prescription_viewed');
  END IF;
  RETURN jsonb_build_object('last', v_last, 'presets', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'lines', x.lines, 'shared', x.shared, 'own', x.created_by = a.staff_id, 'by', s.display_name) ORDER BY x.created_by <> a.staff_id, lower(x.name)), '[]'::jsonb)
     FROM public.rx_presets x JOIN public.staff s ON s.tenant_id = x.tenant_id AND s.id = x.created_by WHERE x.tenant_id = a.tenant_id AND x.removed_at IS NULL AND (x.shared OR x.created_by = a.staff_id)));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.rx_presets_list(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.rx_presets_list(uuid) TO clinic_app;--> statement-breakpoint
-- Fills the draft from a package ({"preset": id}) or the last prescription ({"last": id}, the one the screen showed). A line that a rule refuses is left out and named; the rest goes in.
CREATE FUNCTION public.prescription_fill(p_key text, p_rx uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['doctor']);
  rx public.prescriptions := public.prescription_draft_locked(a.tenant_id, a.branch_id, a.staff_id, p_rx);
  v public.visits;
  v_id uuid;
  v_lines jsonb;
  q jsonb;
  v_n integer := 0;
  v_version uuid;
  v_name text;
  v_why text;
  v_added jsonb := '[]'::jsonb;
  v_left jsonb := '[]'::jsonb;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p - 'preset' - 'last' <> '{}'::jsonb OR (p ? 'preset') = (p ? 'last')
     OR coalesce(p ->> 'preset', p ->> 'last', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: source' USING ERRCODE = '22023';
  END IF;
  v_id := coalesce(p ->> 'preset', p ->> 'last')::uuid;
  IF p ? 'preset' THEN
    SELECT x.lines INTO v_lines FROM public.rx_presets x WHERE x.tenant_id = a.tenant_id AND x.id = v_id AND x.removed_at IS NULL AND (x.shared OR x.created_by = a.staff_id);
  ELSE
    SELECT * INTO v FROM public.visits x WHERE x.tenant_id = a.tenant_id AND x.id = rx.visit_id;
    v_lines := CASE WHEN public.rx_last(v) = v_id THEN public.rx_lines(a.tenant_id, v_id) END;
  END IF;
  IF v_lines IS NULL THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: package or prescription not found' USING ERRCODE = 'P0002';
  END IF;
  FOR q IN SELECT o.l FROM jsonb_array_elements(v_lines) WITH ORDINALITY o(l, n) ORDER BY o.n LOOP
    v_n := v_n + 1;
    v_why := NULL;
    v_version := NULL;
    SELECT cv.id, cv.name INTO v_version, v_name FROM public.catalog_versions cv WHERE cv.tenant_id = a.tenant_id AND cv.item_id = (q ->> 'item_id')::uuid AND cv.state = 'active';
    v_name := coalesce(v_name, q ->> 'name');
    IF v_version IS NULL THEN
      v_why := 'not_in_catalog';
    ELSIF EXISTS (SELECT 1 FROM public.prescription_items i JOIN public.catalog_versions cv ON cv.tenant_id = i.tenant_id AND cv.id = i.catalog_version_id
                   WHERE i.tenant_id = a.tenant_id AND i.prescription_id = rx.id AND i.removed_at IS NULL AND cv.item_id = (q ->> 'item_id')::uuid) THEN
      v_why := 'already';
    ELSIF public.rx_allergy_in_name(a.tenant_id, rx.patient_id, v_name) THEN
      v_why := 'allergy';
    ELSE
      BEGIN
        PERFORM public.prescription_item_add(p_key || '.' || v_n, rx.id, jsonb_strip_nulls(jsonb_build_object('catalog_version_id', v_version, 'quantity', (q ->> 'quantity')::numeric, 'signa', q ->> 'signa', 'external_use', q -> 'external_use', 'supply_days', q -> 'supply_days')));
      EXCEPTION WHEN invalid_parameter_value OR no_data_found OR SQLSTATE 'P0002' THEN
        v_why := CASE WHEN SQLERRM LIKE '%special_item%' THEN 'special_item' WHEN SQLERRM LIKE '%product_without_stock_item%' THEN 'not_in_catalog' ELSE 'refused' END;
      END;
    END IF;
    IF v_why IS NULL THEN
      v_added := v_added || to_jsonb(v_name);
    ELSE
      v_left := v_left || jsonb_build_object('name', v_name, 'why', v_why);
    END IF;
  END LOOP;
  PERFORM public.audit_append('settings_change', 'prescription', rx.id, 'success', CASE WHEN p ? 'preset' THEN 'prescription_from_preset' ELSE 'prescription_from_last' END);
  RETURN jsonb_build_object('added', v_added, 'left', v_left);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prescription_fill(text, uuid, jsonb) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.prescription_fill(text, uuid, jsonb) TO clinic_app;