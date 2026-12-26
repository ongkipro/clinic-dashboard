-- 0371_payments_now_scope: g-money. The view payments_now (0356) reads payments of a branch; it had no row in the scope map. No rights change.
INSERT INTO public.scope_map (table_name, policy_kind, owning_module, reader_roles, writer_service, branch_semantics)
SELECT 'public.payments_now', policy_kind, owning_module, reader_roles, 'none (view)', branch_semantics FROM public.scope_map WHERE table_name = 'public.payments';
