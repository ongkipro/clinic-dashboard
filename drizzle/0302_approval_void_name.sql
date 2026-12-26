-- 0302_approval_void_name: d-money
-- The name of a request as people read it: "Void invoice" was the only English one in Persetujuan. One text in the register, no function, no row of a clinic.
UPDATE public.approval_types SET label = 'Pembatalan tagihan' WHERE key = 'invoice_void';
