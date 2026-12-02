// Start of a session in the house date-time format, "1 Des 2026, 01.58 WIB", for the Sesi Aktif
// list of Profil & Keamanan (both surfaces). A plain module so server pages can call it (the
// security panel itself is a client module).
const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

export const sessionSince = (d: Date): string => `${fmt.format(d)} WIB`;
