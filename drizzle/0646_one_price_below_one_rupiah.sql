-- 0646_one_price_below_one_rupiah: latervisit
-- PR-26: lines of a service have one price when a unit costs the same up to the part of a rupiah a total did not divide into. line_group_one_price (0634) compared the
-- whole rupiah below one price with the whole rupiah above the other, so two prices that both do not divide could stand up to Rp2 apart (100,000 for 3 beside 100,004
-- for 3) and still count as one. Now: no two lines Rp1 or more apart for a unit, compared without a division, and none free beside a paid one. The quantity of a bill
-- line is 1 or more, so one price never stands Rp1 apart by its rounding.
CREATE OR REPLACE FUNCTION public.line_group_one_price(p_tenant uuid, p_lines uuid[]) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.invoice_lines a JOIN public.invoice_lines b ON b.tenant_id = a.tenant_id AND b.id = ANY (p_lines)
     WHERE a.tenant_id = p_tenant AND a.id = ANY (p_lines)
       AND (b.line_total::numeric * a.quantity - a.line_total::numeric * b.quantity >= a.quantity::numeric * b.quantity OR (a.line_total = 0 AND b.line_total > 0)))
$$;
