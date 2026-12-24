-- 0223_booking_dp_below_price (b-cash-1, P01; RULES-BUILD no. 9 DEPOSIT-09, second check): a booking DP at or above the lowest price a
-- branch asks for the item is refused when a catalogue version is written, on every path (Master Layanan, Katalog, the spreadsheet
-- import), because all of them insert into catalog_versions. The lowest price is the smallest of the version's own normal price, the
-- branch prices in force now and those already scheduled. A size limit below the price has no source in law and is not built: the forms
-- give 20 to 30 % as advice.
-- Expand only: versions already stored keep their DP. A branch price lowered later is not judged against the DP here (the price command
-- stays free); the next version of the item is.
CREATE FUNCTION public.catalog_versions_dp_below_price() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.booking_dp_amount >= least(NEW.normal_price, (
       SELECT min(p.price) FROM public.branch_prices p
        WHERE p.tenant_id = NEW.tenant_id AND p.item_id = NEW.item_id AND p.state = 'active' AND p.price IS NOT NULL
          AND (p.effective_from > clock_timestamp()
               OR p.id = (SELECT q.id FROM public.branch_prices q
                           WHERE q.tenant_id = p.tenant_id AND q.branch_id = p.branch_id AND q.item_id = p.item_id AND q.state = 'active'
                             AND q.effective_from <= clock_timestamp()
                           ORDER BY q.effective_from DESC LIMIT 1)))) THEN
    RAISE EXCEPTION 'ERR_INVALID_INPUT: dp_not_below_price' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalog_versions_dp_below_price() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER catalog_versions_dp_below_price BEFORE INSERT ON public.catalog_versions FOR EACH ROW WHEN (NEW.booking_dp_enabled AND NEW.booking_dp_amount IS NOT NULL) EXECUTE FUNCTION public.catalog_versions_dp_below_price();--> statement-breakpoint
ALTER TABLE public.catalog_versions ENABLE ALWAYS TRIGGER catalog_versions_dp_below_price;
