// Hari Ini labels (T-047). A plain module: the server page imports values from here, never from the
// client forms module (T-036 lesson).
export const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
export const time = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
// "Selasa, 1 Des 2026" (the house date format, one formatter for the board and the shift summary).
export const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
// 19:52 "Semua · Menunggu · Belum Bayar · Selesai"; "menunggu" = an open visit (in progress), named for what it shows.
export const VIEWS = { semua: "Semua", menunggu: "Sedang Berjalan", "belum-bayar": "Belum Bayar", selesai: "Selesai" } as const;
export type View = keyof typeof VIEWS;
