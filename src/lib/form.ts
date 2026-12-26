// What the server actions read from a submitted form.
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
/** The time of a field "(WIB)", "2026-12-20T09:30"; null when there is no such day or hour (JavaScript would move 30 February to March). */
export const wibTime = (v: string) => {
  const at = Date.parse(`${v}:00Z`);
  return !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) || Number.isNaN(at) || new Date(at).toISOString().slice(0, 16) !== v ? null : new Date(at - 7 * 3_600_000);
};
/** What was typed, to fill the form again after a refusal: no context fields, no fields of Next, not the idempotency key. */
export const keep = (f: FormData) => Object.fromEntries([...f.entries()].filter(([k, v]) => typeof v === "string" && !k.startsWith("ctx_") && !k.startsWith("$") && k !== "key")) as Record<string, string>;
/** A whole number or whole rupiah as typed: "2", "1.000", "Rp1.250.000". Anything else is NaN: "2.5", "100,5" and "-5" are refused, never read as another number. */
export function wholeOf(s: string): number {
  const t = s.trim().replace(/^Rp\.?\s*/i, "");
  const n = /^(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)$/.test(t) ? Number(t.replaceAll(".", "")) : NaN;
  return Number.isSafeInteger(n) ? n : NaN;
}
/** The amount in a field while somebody types, for sums on the page; what is no whole number counts as 0 (the field refuses it). */
export const typedAmount = (s: string) => wholeOf(s) || 0;
/** Something is typed and it is no whole number: a sum with it would be a wrong figure. */
export const notWhole = (s: string) => s.trim() !== "" && Number.isNaN(wholeOf(s));
/** Every wrong field in one answer, in the order given: a form is refused once, not once per field. Null when all are right. */
export function refusedFields(fields: Record<string, string | false | null | undefined>): { error: string; fields: Record<string, string> } | null {
  const wrong = Object.entries(fields).filter((x): x is [string, string] => Boolean(x[1]));
  if (wrong.length === 0) return null;
  return { error: wrong.length === 1 ? wrong[0][1] : `Ada ${wrong.length} isian yang perlu diperbaiki.`, fields: Object.fromEntries(wrong) };
}
