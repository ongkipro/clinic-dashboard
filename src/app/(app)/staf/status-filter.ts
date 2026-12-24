// The credential states of clinical staff, shared by the filter of the list (@daftar) and its counts beside it (page.tsx).
import type { CredentialStatus } from "../../../modules/org/licences/licences";

// T-050, P3-1.
export const STATUS_FILTERS = [
  { key: "semua", label: "Semua status" },
  { key: "perlu", label: "Perlu tindakan" },
  { key: "tanpa", label: "Tanpa izin lengkap yang berlaku" }, // the figure on Ringkasan Klinis opens it
  { key: "menunggu", label: "Menunggu verifikasi" },
  { key: "habis", label: "Hampir atau sudah habis" },
  { key: "aktif", label: "Terverifikasi" },
] as const;
export const matches = (key: string, { st, complete }: { st: CredentialStatus; complete: boolean }) =>
  key === "semua" ? true
  : key === "tanpa" ? !complete
  : key === "perlu" ? st.kind !== "verified"
  : key === "menunggu" ? st.kind === "pending"
  : key === "habis" ? st.kind === "expiring" || st.kind === "expired"
  : st.kind === "verified";
