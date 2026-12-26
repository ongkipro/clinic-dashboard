-- 0461_reader_roles_as_policy: scope_map (TEN-19) says who reads each table; five rows named other roles than the table's read policy. The policy decides:
-- only the map changes, nobody reads more or less. cash_moves and petty_cash_counts stay: their policy passes no cashier, so fo_cashier never reads them.
-- tests/rls/rls.test.ts compares every row with its policy from now on.
UPDATE public.scope_map SET reader_roles = '{owner,manager,facility_head,records_officer,pharmacist,self}' WHERE table_name = 'public.approvals';--> statement-breakpoint
UPDATE public.scope_map SET reader_roles = '{doctor,nurse,therapist,pharmacist,manager,facility_head,owner,admin_pusat,auditor}' WHERE table_name IN ('public.device_schedules', 'public.logbook_entries');--> statement-breakpoint
UPDATE public.scope_map SET reader_roles = '{doctor,records_officer,facility_head}' WHERE table_name = 'public.record_copy_requests';--> statement-breakpoint
UPDATE public.scope_map SET reader_roles = '{*}' WHERE table_name = 'public.income_tax_rates';
