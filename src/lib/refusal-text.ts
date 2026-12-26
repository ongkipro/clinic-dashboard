// The two refusals every form of a clinic can get, in one wording (WORDS.md chapter 8).

/** ERR_IDEMPOTENCY_CONFLICT: this form was sent before with another content, so what stands in it now was not stored. */
export const SENT_BEFORE = "Isian yang sekarang belum disimpan, karena formulir ini sudah terkirim dengan isi lain. Muat ulang halaman, lalu periksa hasilnya.";

/**
 * ERR_TENANT_SUSPENDED: the clinic is not opened yet, on hold, or leaving (tenant_capability, 0038). An action does not know which; the note
 * above every page does, and tells each role whom to ask (not-open.tsx). So nobody, the Owner least of all, is sent to the Owner here.
 */
export const clinicClosed = (what = "Belum bisa disimpan") => `${what}: klinik belum dibuka, sedang ditangguhkan, atau sudah berhenti. Muat ulang halaman, keterangannya ada di bagian atas.`;
export const CLINIC_CLOSED = clinicClosed();

/** `branch_closed` (0588): the branch has closed, or the day is after its last day open. */
export const BRANCH_CLOSED = "Cabang ini sudah ditutup, atau tanggalnya sesudah hari terakhir buka. Pilih cabang atau tanggal lain.";
