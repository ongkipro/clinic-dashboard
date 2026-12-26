-- 0392_support_kind_payments_now: q-vendor
-- The view payments_now (0356, in the scope map since 0371) had no class for support sessions. 'never': a support session cannot open it, and
-- clinic_operator has no right on it. One row in the list of kinds; no right, no function and no clinic data changes.
INSERT INTO public.support_object_kinds (table_name, support_class) VALUES ('public.payments_now', 'never') ON CONFLICT (table_name) DO NOTHING;
