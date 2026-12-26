-- 0491_stock_value_guard_speed: pspeed
-- Speed only, the same answers. The body of 0247; one comparison changed. A receipt, a sale and a use have no leg (NULL), and NULL AND x is only
-- known after x: so transfer_in_value (six joins, planned again at every call, about 1 ms) ran for every movement of stock while the clinic's lock
-- was held. An opening stock of 2,000 rows held that lock about 11 s, now 6 to 7 s. A NULL never refused anything before and does not now.
CREATE OR REPLACE FUNCTION public.stock_movement_values_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  m public.stock_movements;
  c public.stock_costs;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'movement values are never changed or deleted' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO m FROM public.stock_movements x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.movement_id;
  IF NOT FOUND OR (m.branch_id, m.item_id, m.quantity, m.seq) IS DISTINCT FROM (NEW.branch_id, NEW.item_id, NEW.quantity, NEW.seq)
     OR EXISTS (SELECT 1 FROM public.stock_movements x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id AND x.seq > NEW.seq) THEN
    RAISE EXCEPTION 'a value row values the newest movement of its item' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO c FROM public.stock_costs x WHERE x.tenant_id = NEW.tenant_id AND x.branch_id = NEW.branch_id AND x.item_id = NEW.item_id;
  IF NOT FOUND OR (c.quantity + NEW.quantity, c.value + NEW.value, c.uncosted_quantity + NEW.uncosted_qty)
                   IS DISTINCT FROM (NEW.quantity_after, NEW.value_after, NEW.uncosted_after) THEN
    RAISE EXCEPTION 'a value row continues its item''s cost' USING ERRCODE = '42501';
  END IF;
  IF m.leg IS NOT DISTINCT FROM 'in' AND NOT EXISTS (SELECT 1 FROM public.transfer_in_value(m) x WHERE x.value = NEW.value AND x.uncosted = NEW.uncosted_qty) THEN
    RAISE EXCEPTION 'an in leg carries its out leg''s value' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;
