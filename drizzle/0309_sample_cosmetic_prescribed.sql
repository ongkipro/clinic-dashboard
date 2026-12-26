-- d-goods. Sampel: a product registered as a cosmetic or a device stays a possible sample after a doctor once put it on a prescription (sunscreen, for example).
-- Before, stock_item_no_sample (0233) refused every product that was ever prescribed; stock_item_medicine (0234, 0253) already knows the difference. Medicines,
-- toxins, vials, special and high-value items stay refused. Expand-only: one function body.
CREATE OR REPLACE FUNCTION public.stock_item_no_sample(si public.stock_items) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT si.high_value OR si.toxin OR si.vial_size IS NOT NULL OR public.item_is_medicine(si.tenant_id, si.catalog_item_id) OR public.stock_item_medicine(si)
      OR NOT EXISTS (SELECT 1 FROM public.catalog_items ci WHERE ci.tenant_id = si.tenant_id AND ci.id = si.catalog_item_id AND ci.kind = 'product')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.stock_item_no_sample(public.stock_items) FROM PUBLIC;
