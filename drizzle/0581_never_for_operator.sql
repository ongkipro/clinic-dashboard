-- 0581_never_for_operator: wgoods. Tables of class never (support_object_kinds) had an operator read policy and grant from their own migrations. The class already kept them out of every
-- support session; the rule is that such a table has no policy at all (TEN-19). Rights only become less. Rollback: the two statements of each table's own migration.
DROP POLICY device_prices_operator_read ON public.device_prices;--> statement-breakpoint
REVOKE SELECT ON public.device_prices FROM clinic_operator;--> statement-breakpoint
DROP POLICY device_repairs_operator_read ON public.device_repairs;--> statement-breakpoint
REVOKE SELECT ON public.device_repairs FROM clinic_operator;--> statement-breakpoint
DROP POLICY goods_requests_operator_read ON public.goods_requests;--> statement-breakpoint
REVOKE SELECT ON public.goods_requests FROM clinic_operator;--> statement-breakpoint
DROP POLICY goods_request_lines_operator_read ON public.goods_request_lines;--> statement-breakpoint
REVOKE SELECT ON public.goods_request_lines FROM clinic_operator;--> statement-breakpoint
DROP POLICY goods_request_links_operator_read ON public.goods_request_links;--> statement-breakpoint
REVOKE SELECT ON public.goods_request_links FROM clinic_operator;--> statement-breakpoint
DROP POLICY room_levels_operator_read ON public.room_levels;--> statement-breakpoint
REVOKE SELECT ON public.room_levels FROM clinic_operator;--> statement-breakpoint
DROP POLICY room_refills_operator_read ON public.room_refills;--> statement-breakpoint
REVOKE SELECT ON public.room_refills FROM clinic_operator;--> statement-breakpoint
DROP POLICY room_refill_lines_operator_read ON public.room_refill_lines;--> statement-breakpoint
REVOKE SELECT ON public.room_refill_lines FROM clinic_operator;--> statement-breakpoint
DROP POLICY stock_making_switches_operator_read ON public.stock_making_switches;--> statement-breakpoint
REVOKE SELECT ON public.stock_making_switches FROM clinic_operator;--> statement-breakpoint
DROP POLICY stock_formulas_operator_read ON public.stock_formulas;--> statement-breakpoint
REVOKE SELECT ON public.stock_formulas FROM clinic_operator;--> statement-breakpoint
DROP POLICY stock_makings_operator_read ON public.stock_makings;--> statement-breakpoint
REVOKE SELECT ON public.stock_makings FROM clinic_operator;--> statement-breakpoint
DROP POLICY stock_making_lines_operator_read ON public.stock_making_lines;--> statement-breakpoint
REVOKE SELECT ON public.stock_making_lines FROM clinic_operator;--> statement-breakpoint
DROP POLICY supplier_accounts_operator_read ON public.supplier_accounts;--> statement-breakpoint
REVOKE SELECT ON public.supplier_accounts FROM clinic_operator;
