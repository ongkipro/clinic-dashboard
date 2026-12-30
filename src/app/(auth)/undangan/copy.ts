// One neutral answer for every unusable invitation (unknown, used, cancelled or expired). A plain module: a "use server" module may
// export only async functions.
export const GONE_WHAT = "Undangan ini tidak berlaku lagi.";
export const GONE_ASK = "Kalau sudah pernah Anda terima, langsung masuk. Kalau belum, minta undangan baru dari Owner atau Admin Pusat klinik Anda. Kalau Anda Owner pertama, minta undangan baru ke tim KlinikMu.";
export const GONE = `${GONE_WHAT} ${GONE_ASK}`;
// The same words whatever the reason, so the holder of a link never learns whether the address has an account.
export const NO_ACCOUNT_MADE = "Akun belum bisa dibuat dari undangan ini. Kalau Anda pernah memakai KlinikMu dengan email ini, masuk dulu, lalu buka undangan lagi. Kalau belum, hubungi yang mengundang Anda.";
// No answer, or a failure in the middle: the invitation may have been accepted.
export const LOST = "Undangan belum pasti diterima. Coba masuk dengan email undangan. Kalau belum bisa, buka tautan undangan ini lagi.";
