-- 0315_receipt_paper_twice: d-goods
-- The same delivery note for the same batch is received once. After a lost answer or by two people the goods stood twice in the stock and in the debt
-- to the supplier, and nothing said so. A corrected receipt does not count; a supplier that really brings more gets a marked number. Every stock
-- writer holds the tenant's actor lock, so two receipts at once see each other.
CREATE FUNCTION public.supplier_receipts_paper_once() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.supplier_receipts r
              WHERE r.tenant_id = NEW.tenant_id AND r.branch_id = NEW.branch_id AND r.supplier_id = NEW.supplier_id AND r.batch_id = NEW.batch_id
                AND lower(btrim(r.delivery_note)) = lower(btrim(NEW.delivery_note)) AND r.source_id <> NEW.source_id
                AND NOT public.goods_receipt_reversed(r.tenant_id, r.source_kind, r.source_id)) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: delivery_note_used' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.supplier_receipts_paper_once() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER supplier_receipts_paper_once BEFORE INSERT ON public.supplier_receipts FOR EACH ROW WHEN (NEW.delivery_note IS NOT NULL) EXECUTE FUNCTION public.supplier_receipts_paper_once();
