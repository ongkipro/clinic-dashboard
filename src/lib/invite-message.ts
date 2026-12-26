// The message an inviter copies together with a one-time link (ACCOUNT-FLOWS T11). Nothing is sent by the app: the person who knows the
// invited one sends it, and the link stands in the text only on their own screen.
export function inviteMessage(i: { name: string; clinic?: string; link: string; authenticator: boolean; /** somebody who comes back: they have an account, and the link works from this day on */ from?: string }): string {
  if (i.from) {
    return [
      `Halo ${i.name}, selamat datang kembali${i.clinic ? ` di ${i.clinic}` : ""}.`,
      `Mulai ${i.from}, buka tautan ini lalu masuk dengan email dan kata sandi Anda yang lama: ${i.link}`,
      "Berlaku 7 hari sejak hari itu dan hanya untuk Anda, jangan diteruskan.",
      "Lupa kata sandi? Beri tahu klinik.",
    ].join("\n");
  }
  return [
    `Halo ${i.name}, Anda diundang ke ${i.clinic ? `KlinikMu untuk ${i.clinic}` : "tim KlinikMu"}.`,
    `Buka tautan ini untuk membuat kata sandi: ${i.link}`,
    "Berlaku 7 hari dan hanya untuk Anda, jangan diteruskan.",
    ...(i.authenticator ? ["Siapkan ponsel untuk memasang aplikasi autentikator."] : []),
  ].join("\n");
}
