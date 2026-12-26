-- 0422_tax_correction_keys: q-tax
-- Schema contract 05 par. 3.1: a foreign key between tables of a clinic points at (tenant_id, id). payout_tax_corrections (0349) pointed at the
-- (tenant, batch, person) key of payout_batch_lines; it now points at the batch and at the person. commission_tax_correct finds the line itself, and lines are never deleted.
ALTER TABLE "payout_tax_corrections" ADD CONSTRAINT "payout_tax_corrections_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."payout_batches"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_tax_corrections" ADD CONSTRAINT "payout_tax_corrections_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_tax_corrections" DROP CONSTRAINT "payout_tax_corrections_line_fk";
