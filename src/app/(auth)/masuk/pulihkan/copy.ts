// One neutral answer for every unusable recovery link (unknown, used, cancelled, expired or no longer allowed). A plain module: a
// "use server" module may export only async functions.
export const GONE_WHAT = "Tautan pemulihan ini tidak berlaku lagi.";
export const GONE_ASK = "Minta tautan baru dari orang yang memberikannya.";
export const GONE = `${GONE_WHAT} ${GONE_ASK}`;
// The link was open when the form was drawn: this very sending may have used it, and only its answer was lost.
export const GONE_SENT_ASK = "Coba masuk dulu dengan kata sandi yang baru Anda buat. Kalau belum bisa, minta tautan baru dari orang yang memberikannya.";
// No answer: the new password may have been saved, and then the link is used.
export const LOST = "Kata sandi belum pasti tersimpan. Coba masuk dengan kata sandi baru. Kalau belum bisa, coba simpan lagi di sini.";
