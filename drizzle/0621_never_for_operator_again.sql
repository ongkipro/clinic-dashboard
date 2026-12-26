-- 0621_never_for_operator_again: leadgate. As 0581: ten more tables of class never (support_object_kinds) had an operator read policy and grant from their own migrations. The class already kept them
-- out of every support session; such a table has no policy at all (TEN-19). quick_replies was class config without a policy; the app itself reads it
-- through functions only and support may never read more than the app, so it becomes never (the switch of the trigger as in 0226). Rights only become less.
-- Rollback: the two statements of each table's own migration, and class config for quick_replies.
DROP POLICY commission_questions_operator_read ON public.commission_questions;--> statement-breakpoint
REVOKE SELECT ON public.commission_questions FROM clinic_operator;--> statement-breakpoint
DROP POLICY gateway_settlement_machines_operator_read ON public.gateway_settlement_machines;--> statement-breakpoint
REVOKE SELECT ON public.gateway_settlement_machines FROM clinic_operator;--> statement-breakpoint
DROP POLICY member_levels_operator_read ON public.member_levels;--> statement-breakpoint
REVOKE SELECT ON public.member_levels FROM clinic_operator;--> statement-breakpoint
DROP POLICY patient_members_operator_read ON public.patient_members;--> statement-breakpoint
REVOKE SELECT ON public.patient_members FROM clinic_operator;--> statement-breakpoint
DROP POLICY payment_machine_uses_operator_read ON public.payment_machine_uses;--> statement-breakpoint
REVOKE SELECT ON public.payment_machine_uses FROM clinic_operator;--> statement-breakpoint
DROP POLICY payment_machines_operator_read ON public.payment_machines;--> statement-breakpoint
REVOKE SELECT ON public.payment_machines FROM clinic_operator;--> statement-breakpoint
DROP POLICY platform_offers_operator_read ON public.platform_offers;--> statement-breakpoint
REVOKE SELECT ON public.platform_offers FROM clinic_operator;--> statement-breakpoint
DROP POLICY shift_machine_slips_operator_read ON public.shift_machine_slips;--> statement-breakpoint
REVOKE SELECT ON public.shift_machine_slips FROM clinic_operator;--> statement-breakpoint
DROP POLICY shift_notes_operator_read ON public.shift_notes;--> statement-breakpoint
REVOKE SELECT ON public.shift_notes FROM clinic_operator;--> statement-breakpoint
DROP POLICY voucher_platforms_operator_read ON public.voucher_platforms;--> statement-breakpoint
REVOKE SELECT ON public.voucher_platforms FROM clinic_operator;--> statement-breakpoint
ALTER TABLE public.support_object_kinds DISABLE TRIGGER support_object_kinds_immutable;--> statement-breakpoint
UPDATE public.support_object_kinds SET support_class = 'never' WHERE table_name = 'public.quick_replies';--> statement-breakpoint
ALTER TABLE public.support_object_kinds ENABLE TRIGGER support_object_kinds_immutable;
