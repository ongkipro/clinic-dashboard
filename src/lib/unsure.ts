// What an action answers when an error is not a refusal: the connection to the database broke, or the program failed. The form stays with what
// was typed; a thrown error would put the error page in its place. A `redirect` or `notFound` of Next is passed on. The log holds the name and
// the SQLSTATE only (OBS-1).
import { unstable_rethrow } from "next/navigation";

export const UNSURE = "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
/** Nothing was to be stored: a search, a trial run. */
export const NOT_READ = "Data belum bisa dibaca. Coba lagi.";

export function unsure(area: string, e: unknown, say: string = UNSURE): string {
  unstable_rethrow(e);
  console.error(`${area}: action failed`, { error: e instanceof Error ? e.name : "unknown", code: (e as { code?: unknown } | null)?.code });
  return say;
}
