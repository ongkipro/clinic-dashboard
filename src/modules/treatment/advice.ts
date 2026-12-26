// What the app suggests beside a planned treatment when the patient is pregnant, breast feeding or takes isotretinoin (DECIDED-q-clinical C5, C6; section 3.3 names
// the sources and how sure each line is). A suggestion for the doctor and the room, shown only after the branch confirmed Angka Awal Klinis. It never blocks and it is
// never shown to the front office or the Beauty Consultant: they read "Tanyakan ke dokter dulu".
export type AdviceKind = "facial" | "peel" | "light" | "needling" | "aesthetic" | "injection" | "infusion";
export type SaidAnswer = { a: "yes" | "no" | "unknown"; note?: string; last?: string };
export type Said = { pregnancy: string[]; answers: { pregnancy?: SaidAnswer; isotretinoin?: SaidAnswer } };

export const ADVICE: Record<AdviceKind, { label: string; pregnant: string; nursing: string }> = {
  facial: { label: "Facial biasa", pregnant: "Boleh, tanpa alat listrik, retinoid, dan asam salisilat.", nursing: "Boleh." },
  peel: { label: "Peeling", pregnant: "Tunda. Dokter dapat memilih asam glikolat atau laktat ringan.", nursing: "Dokter memutuskan." },
  light: { label: "Laser, IPL, RF, HIFU", pregnant: "Tunda sampai setelah melahirkan.", nursing: "Dokter memutuskan, perhatikan krim bius." },
  needling: { label: "Microneedling", pregnant: "Tunda.", nursing: "Dokter memutuskan." },
  aesthetic: { label: "Botox, filler, skin booster, tanam benang", pregnant: "Tunda.", nursing: "Tunda." },
  injection: { label: "Suntikan", pregnant: "Tunda.", nursing: "Skin booster: tunda. Suntikan lain: dokter memutuskan." },
  infusion: { label: "Infus", pregnant: "Tunda.", nursing: "Dokter memutuskan." },
};
export const ADVICE_HEAD = "Saran, dokter yang memutuskan.";
export const ADVICE_BASIS = "Untuk sebagian besar tindakan belum ada bukti yang cukup pada ibu hamil dan menyusui, jadi sarannya hati-hati.";
export const ISOTRETINOIN = [
  "Disarankan menunggu sampai 6 bulan setelah obat terakhir.",
  "Untuk peeling ringan, laser bulu, laser tanpa luka, dan microneedling, dokter dapat memutuskan lebih cepat dan menulis alasannya.",
  "Laser ablatif fraksional dan waxing: tunggu 6 bulan. Jangan mengerjakan laser ablatif penuh atau dermabrasi dalam waktu itu.",
] as const;

const KIND: Record<string, AdviceKind> = {
  facial: "facial", peeling_chemical: "peel", laser_ablative: "light", laser_non_ablative: "light", microneedling: "needling", toxin: "aesthetic", filler: "aesthetic", threads: "aesthetic", injection: "injection", infusion: "infusion",
};
/** Radiofrequency, HIFU and IPL have no category of their own: their device says it. */
export const adviceKind = (category: string | null | undefined, devices: readonly string[]): AdviceKind | null =>
  devices.some((d) => ["ipl", "rf", "hifu", "laser", "laser_ablative", "laser_non_ablative"].includes(d)) ? "light" : Object.hasOwn(KIND, category ?? "") ? KIND[category!] : null;

export type Condition = "pregnant" | "nursing";
const words = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
/** From the words that were written: "tidak hamil, sedang menyusui" is nursing. "Ya" without more is both, so both lines are shown;
 * where only one of the two is denied the other stands, and nothing where both are. */
export function conditionsOf(text: string): Condition[] {
  const denied: string[] = [];
  const t = words(text).replace(/\b(?:tidak|tdk|bukan|belum|tak)(?: sedang| lagi)? (?:hamil|menyusui)\b(?: (?:atau|dan|maupun) (?:tidak )?(?:hamil|menyusui)\b)?/g, (x) => { denied.push(x); return " "; });
  const out: Condition[] = [];
  if (/\bhamil|kehamilan|mengandung|trimester/.test(t)) out.push("pregnant");
  if (/menyusu|laktasi|\basi\b/.test(t)) out.push("nursing");
  if (out.length) return out;
  const no = denied.join(" ");
  return [...(no.includes("hamil") ? [] : ["pregnant" as const]), ...(no.includes("menyusui") ? [] : ["nursing" as const])];
}
/** What the patient said, by the doctor's own answer first, else by the intake. `no` tells which intake texts say no (the callers' rule). */
export function saidConditions(said: Said, no: (text: string) => boolean): Condition[] {
  const own = said.answers.pregnancy;
  if (own?.a === "no") return [];
  const texts = own?.a === "yes" ? [own.note ?? ""] : said.pregnancy.filter((x) => !no(x));
  const found = (["pregnant", "nursing"] as const).filter((c) => texts.some((x) => conditionsOf(x).includes(c)));
  return own?.a === "yes" && found.length === 0 ? ["pregnant", "nursing"] : found; // a "ya" whose note denies both stays a "ya"
}
/** The day six months after the last isotretinoin; the answer "ya" without a day gives null. Not `ends` once that day has come: nothing to say then. */
export function isotretinoinUntil(x: SaidAnswer | undefined, today: string): { until: string | null } | null {
  if (x?.a !== "yes") return null;
  if (!x.last) return { until: null };
  const [y, m, d] = x.last.split("-").map(Number);
  const end = new Date(Date.UTC(y, m - 1 + 6, 1));
  end.setUTCDate(Math.min(d, new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate()));
  const until = end.toISOString().slice(0, 10);
  return until > today ? { until } : null;
}
/** The kinds isotretinoin matters for: what wounds or heats the skin. */
export const isotretinoinMatters = (k: AdviceKind | null) => k === "peel" || k === "light" || k === "needling";
