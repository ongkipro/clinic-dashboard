// The names of the roles, apart from the shell: a client component that shows one must not pull in the shell, which reads the request.
import type { VendorRole } from "./server";

export const VENDOR_ROLE_LABEL: Record<VendorRole, string> = {
  platform_owner: "Pemilik Platform",
  onboarding: "Penyiapan Klinik",
  support: "Dukungan",
  vendor_finance: "Keuangan",
  vendor_auditor: "Auditor",
};
