// Calls the Better Auth API on the same origin. Errors map to the UI-5 copy patterns;
// raw server messages are never shown.
export type ApiResult = { ok: true; data: Record<string, unknown> } | { ok: false; message: string; code?: string };

export const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Email atau kata sandi salah.",
  LOGIN_TEMPORARILY_LOCKED: "Terlalu banyak percobaan masuk. Coba lagi dalam 15 menit.",
  INVALID_CODE: "Kode tidak cocok. Periksa jam di ponsel Anda lalu coba lagi.",
  // The plugin's names for a recovery code that is wrong or used, and for a sign-in that waited too long for its code.
  INVALID_BACKUP_CODE: "Kode cadangan tidak cocok atau sudah pernah dipakai. Coba kode lain.",
  INVALID_TWO_FACTOR_COOKIE: "Waktu untuk memasukkan kode sudah habis. Masuk lagi dengan kata sandi.",
  INVALID_PASSWORD: "Kata sandi salah.",
  TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE: "Terlalu banyak percobaan. Masuk ulang untuk mencoba lagi.",
  // Better Auth's second-factor lockout (DEC-010: 5 wrong codes, 15 minutes), at sign-in and
  // at a step-up (HYG-007).
  ACCOUNT_TEMPORARILY_LOCKED: "Akun dikunci sementara. Coba lagi dalam 15 menit.",
  ADDRESS_NOT_ALLOWED: "Masuk hanya dari jaringan kantor yang diizinkan.",
  // The console page belongs to another sign-in (vendor/_lib/step-up.ts).
  OTHER_SESSION: "Sesi masuk di browser ini sudah berganti sejak halaman ini dibuka. Muat ulang halaman untuk melihat akun yang sedang masuk.",
  // The session gate refused the call (IAM-7 idle lock, or a second factor still owed): reloading shows the right screen.
  SESSION_LOCKED: "Sesi terkunci. Muat ulang halaman, lalu masuk kembali untuk melanjutkan.",
};

/** /two-factor/disable, asked again after its answer got lost: the authenticator may be off already. A role that needs one is held by the
 *  session gate then, which also answers for a locked session; so the next step, the new key, is asked and decides. */
export const OFF_ALREADY = ["SESSION_LOCKED", "BACKUP_CODES_NOT_ENABLED"];

// `base`: the auth API of this surface (clinic app /api/auth; vendor console
// /vendor/api/auth, SEC-21).
export async function callAuth(path: string, body: unknown, base = "/api/auth", headers?: Record<string, string>): Promise<ApiResult> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: "Koneksi terputus. Coba Lagi." };
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return { ok: true, data };
  const code = typeof data.code === "string" ? data.code : undefined;
  if (res.status === 429 && !(code && MESSAGES[code])) {
    // The limit per address (3 sign-ins in 10 seconds): at opening time a whole branch signs in through one connection.
    const wait = Number(res.headers?.get("x-retry-after"));
    const network = path === "/sign-in/email" ? "Banyak percobaan masuk dari jaringan ini." : "Terlalu banyak percobaan.";
    return { ok: false, code, message: wait > 0 ? `${network} Tunggu ${Math.ceil(wait)} detik, lalu coba lagi.` : `${network} Coba lagi sebentar lagi.` };
  }
  // The password policy message is our own Indonesian copy (src/auth/policy.ts).
  if (data.code === "PASSWORD_POLICY" && typeof data.message === "string") return { ok: false, code, message: data.message };
  return { ok: false, code, message: MESSAGES[String(code)] ?? "Permintaan tidak dapat diproses. Coba Lagi." };
}

/** A recovery code as it is stored: ten letters and digits with a hyphen in the middle, however it was typed or pasted. */
export function recoveryCode(typed: string): string {
  const bare = typed.replace(/[^0-9A-Za-z]/g, "");
  return bare.length === 10 ? `${bare.slice(0, 5)}-${bare.slice(5)}` : typed.replace(/\s/g, "");
}
