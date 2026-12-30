// Antrean labels (T-048). A plain module: the server page imports values from here, never from the client
// forms module (T-036 lesson).

// Keperluan of a walk-in, optional (0229): the values of visits.purpose with their words.
export const PURPOSE: Record<string, string> = { konsultasi: "Konsultasi", sesi_paket: "Sesi paket", kontrol: "Kontrol", produk: "Produk" };
// The purpose the next walk-in is posted with: the choice stays after a refusal and never passes to the next patient. `at`: the answer it was
// chosen under; `given`: the last answer that gave a number.
export const purposeNow = (picked: { value: string; at: number }, given: number | undefined) => (given !== undefined && picked.at < given ? "" : picked.value);
export const ZONE: Record<string, string> = { "Asia/Jakarta": "WIB", "Asia/Makassar": "WITA", "Asia/Jayapura": "WIT" };
export const time = (d: Date, tz: string) => new Intl.DateTimeFormat("id-ID", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
export const dayLabel = (d: string) => new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
/** A room in a picker that is about rooms already: "Periksa 1", so the number still shows in a narrow one. */
export const roomShort = (name: string): string => name.replace(/^ruang\s+(?=\S)/i, "");
