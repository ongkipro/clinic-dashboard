-- HYG-AUDIT-25 wave 19 (lane w19-special; PR-18 special drugs, owner answer in TRIAGE-FINAL): (a) the pharmacist (APJ) retires a
-- wrongly marked special item with a reason; (b) treatment-room materials never request or issue a special item.
--
-- (1) pharmacy_special_items gains retired_at / retired_by / retire_reason, set once together (CHECK: all null or all set, reason 3–300).
--     The row stays (history kept); the guard trigger now allows exactly one UPDATE: null → retired, every other column unchanged.
--     DELETE and any other UPDATE stay refused. The one-mark-per-item UNIQUE becomes a partial unique index over live marks, so a
--     retired item can be marked again (special_item_add unchanged: its unique_violation handler still answers "already listed").
-- (2) pharmacy_special(tenant, catalog item) reads live marks only (retired_at IS NULL). Every prescription / dispensing / cashier /
--     selection guard calls this function, so a retired mark stops refusing everywhere at once.
-- (3) special_item_retire(catalog_item, reason): pharmacist only (pharmacy_actor), retires the live mark of the catalog item;
--     not marked → ERR_NOT_FOUND; audited (settings_change, pharmacy_special_item, special_item_retired).
-- (4) Room materials (b): the triage named one guard in material_request_create, but selection_prepare_materials (0082) inserts
--     material_request_lines directly, and a mark added after a request was opened would still let it be issued. So the guard sits
--     on the line tables every path writes: a BEFORE INSERT trigger on material_request_lines and material_issue_lines refuses a
--     special item ('ERR_INVALID_INPUT: special_item'). From the mark on, a special item cannot enter a room. Consumption is not
--     guarded (review M1): it never exceeds what was issued, and stock issued before the mark may have been used on the patient,
--     so treatment finish records it honestly instead of forcing a false return or waste. Return and waste stay allowed.

ALTER TABLE public.pharmacy_special_items
  ADD COLUMN "retired_at" timestamp with time zone,
  ADD COLUMN "retired_by" uuid,
  ADD COLUMN "retire_reason" text;--> statement-breakpoint
ALTER TABLE public.pharmacy_special_items ADD CONSTRAINT "pharmacy_special_items_retire_check" CHECK (
  ("retired_at" IS NULL AND "retired_by" IS NULL AND "retire_reason" IS NULL)
  OR ("retired_at" IS NOT NULL AND "retired_by" IS NOT NULL AND length(btrim("retire_reason")) BETWEEN 3 AND 300));--> statement-breakpoint
ALTER TABLE public.pharmacy_special_items ADD CONSTRAINT "pharmacy_special_items_retired_by_fk" FOREIGN KEY ("tenant_id","retired_by") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE public.pharmacy_special_items DROP CONSTRAINT "pharmacy_special_items_item_key";--> statement-breakpoint
CREATE UNIQUE INDEX "pharmacy_special_items_live_key" ON public.pharmacy_special_items ("tenant_id","catalog_item_id") WHERE "retired_at" IS NULL;--> statement-breakpoint

-- Guard: insert, or retire once (only the three retire columns change, from null). Same staff_access lock as the shared guard.
CREATE FUNCTION public.pharmacy_special_items_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('staff_access:' || coalesce(NEW.tenant_id, OLD.tenant_id)::text, 0));
  IF TG_OP = 'INSERT' THEN
    IF NEW.retired_at IS NOT NULL THEN
      RAISE EXCEPTION 'pharmacy_special_items rows are inserted live' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.retired_at IS NULL AND NEW.retired_at IS NOT NULL
     AND (to_jsonb(NEW) - '{retired_at,retired_by,retire_reason}'::text[]) = (to_jsonb(OLD) - '{retired_at,retired_by,retire_reason}'::text[]) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'pharmacy_special_items rows are never changed or deleted, only retired once' USING ERRCODE = '42501';
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacy_special_items_guard() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER pharmacy_special_items_guard ON public.pharmacy_special_items;--> statement-breakpoint
CREATE TRIGGER pharmacy_special_items_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pharmacy_special_items FOR EACH ROW EXECUTE FUNCTION public.pharmacy_special_items_guard();--> statement-breakpoint
ALTER TABLE public.pharmacy_special_items ENABLE ALWAYS TRIGGER pharmacy_special_items_guard;--> statement-breakpoint

-- Live marks only (latest body 0082; signature, volatility and search_path unchanged).
CREATE OR REPLACE FUNCTION public.pharmacy_special(p_tenant uuid, p_catalog_item uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.pharmacy_special_items s WHERE s.tenant_id = p_tenant AND s.catalog_item_id = p_catalog_item AND s.retired_at IS NULL)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.pharmacy_special(uuid, uuid) FROM PUBLIC;--> statement-breakpoint

-- Cabut Tanda Khusus: the pharmacist (APJ) retires the live mark of a catalog item with a reason. The row and its history stay.
CREATE FUNCTION public.special_item_retire(p_catalog_item uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  a record := public.pharmacy_actor(ARRAY['pharmacist']);
  v_id uuid;
BEGIN
  IF length(btrim(coalesce(p_reason, ''))) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: reason' USING ERRCODE = '22023';
  END IF;
  SELECT s.id INTO v_id FROM public.pharmacy_special_items s
   WHERE s.tenant_id = a.tenant_id AND s.catalog_item_id = p_catalog_item AND s.retired_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ERR_NOT_FOUND: not listed' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.pharmacy_special_items SET retired_at = clock_timestamp(), retired_by = a.staff_id, retire_reason = btrim(p_reason)
   WHERE tenant_id = a.tenant_id AND id = v_id;
  PERFORM public.audit_append('settings_change', 'pharmacy_special_item', v_id, 'success', 'special_item_retired');
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.special_item_retire(uuid, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.special_item_retire(uuid, text) TO clinic_app;--> statement-breakpoint

-- (b) No special item in a room's material request or issue, whatever definer writes the line.
CREATE FUNCTION public.material_lines_no_special() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.stock_items si WHERE si.tenant_id = NEW.tenant_id AND si.id = NEW.item_id
               AND public.pharmacy_special(si.tenant_id, si.catalog_item_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: special_item' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.material_lines_no_special() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER material_request_lines_no_special BEFORE INSERT ON public.material_request_lines FOR EACH ROW EXECUTE FUNCTION public.material_lines_no_special();--> statement-breakpoint
ALTER TABLE public.material_request_lines ENABLE ALWAYS TRIGGER material_request_lines_no_special;--> statement-breakpoint
CREATE TRIGGER material_issue_lines_no_special BEFORE INSERT ON public.material_issue_lines FOR EACH ROW EXECUTE FUNCTION public.material_lines_no_special();--> statement-breakpoint
ALTER TABLE public.material_issue_lines ENABLE ALWAYS TRIGGER material_issue_lines_no_special;
