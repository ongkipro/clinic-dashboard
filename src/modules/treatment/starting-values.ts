// Angka Awal Klinis (0344): the researched proposal for a beauty clinic and the one confirmation that switches it on. Nothing here is in force by itself: the
// responsible doctor of a branch, with a valid STR and SIP there, reads it, changes it and confirms it with name and date; the database checks the licence, takes
// all rows or none and keeps every older row. Values, sources and confidence: DECIDED-q-clinical.md sections 3 to 6; how to change one: FUTURE-CHANGES.md.
// Plain data without the database: the client form reads the same list. The reads and commands are in adopt-values.ts.
import type { Moment } from "./intervals";

export const SORTS = ["facial", "body", "peel_light", "peel_medium", "microneedling", "laser_toning", "ipl_face", "hair_face", "hair_body", "laser_other", "laser_ablative", "rf", "hifu", "toxin", "filler",
  "skin_booster", "injection_other", "infusion", "threads"] as const;
export type Sort = (typeof SORTS)[number];

/** `minDays`: the app warns below it, so it is the shortest spacing sources and clinics call normal. `usual` stands beside the field. `source` is stored with the row. */
type Proposal = { label: string; minDays: number | null; telepon: number[]; kontrol: number[]; usual: string; source: string | null };
export const PROPOSAL: Record<Sort, Proposal> = {
  facial: { label: "Facial biasa", minDays: null, telepon: [], kontrol: [], usual: "Tidak ada batas medis yang ditemukan.", source: null },
  body: { label: "Perawatan badan", minDays: null, telepon: [], kontrol: [], usual: "Tidak ada batas medis yang ditemukan.", source: null },
  peel_light: { label: "Peeling ringan", minDays: 14, telepon: [7], kontrol: [], usual: "Biasanya 2 sampai 4 minggu. Kulit gelap atau mudah berbekas: 4 minggu.", source: "Alodokter dan Cleveland Clinic: peeling ringan tiap 2 sampai 5 minggu" },
  peel_medium: { label: "Peeling sedang", minDays: 180, telepon: [3], kontrol: [14], usual: "Biasanya 6 sampai 12 bulan.", source: "Cleveland Clinic: peeling sedang 6 sampai 12 bulan; Alodokter: pulih 7 sampai 14 hari" },
  microneedling: { label: "Microneedling", minDays: 28, telepon: [7], kontrol: [], usual: "Biasanya 3 sampai 8 minggu.", source: "Cleveland Clinic: 3 sampai 8 minggu; klinik di Indonesia: 4 minggu" },
  laser_toning: { label: "Laser toning (tenaga rendah)", minDays: 14, telepon: [], kontrol: [], usual: "Biasanya 2 sampai 4 minggu.", source: "Studi laser toning untuk melasma (PMC6676813, PMC9323185): tiap 15 hari" },
  ipl_face: { label: "IPL wajah", minDays: 28, telepon: [3], kontrol: [], usual: "Biasanya 3 sampai 4 minggu.", source: "Studi IPL wajah (PMID 14964745): tiap 4 minggu" },
  hair_face: { label: "Laser atau IPL bulu, wajah", minDays: 28, telepon: [3], kontrol: [], usual: "Biasanya 4 sampai 6 minggu.", source: "AAD, NHS dan Halodoc: laser bulu tiap 4 sampai 6 minggu" },
  hair_body: { label: "Laser atau IPL bulu, badan", minDays: 28, telepon: [3], kontrol: [], usual: "Biasanya 4 sampai 8 minggu. Badan sering 6 minggu.", source: "AAD, NHS dan Halodoc: laser bulu tiap 4 sampai 6 minggu" },
  laser_other: { label: "Laser lain tanpa luka", minDays: null, telepon: [3], kontrol: [], usual: "Studi memakai 2 sampai 6 minggu, tergantung alat. Ikuti manual alat.", source: "Lepuh muncul dalam 3 hari (AAD); jarak mengikuti manual alat" },
  laser_ablative: { label: "Laser ablatif", minDays: 28, telepon: [1, 3], kontrol: [7], usual: "Untuk CO2 fraksional. Laser ablatif penuh: dokter yang memutuskan.", source: "Studi CO2 fraksional (PMID 24018777): jarak 1 bulan sama amannya dengan 3 bulan" },
  rf: { label: "RF (radiofrekuensi)", minDays: null, telepon: [], kontrol: [], usual: "Ikuti manual alat.", source: null },
  hifu: { label: "HIFU", minDays: 90, telepon: [], kontrol: [], usual: "Ikuti manual alat.", source: "Praktik umum HIFU, bukti terbatas; manual alat lebih utama" },
  toxin: { label: "Botox", minDays: 90, telepon: [], kontrol: [14], usual: "Biasanya 3 sampai 4 bulan.", source: "Label BOTOX Cosmetic (FDA): lebih sering dari tiap 3 bulan belum diuji" },
  filler: { label: "Filler", minDays: 14, telepon: [1, 3], kontrol: [14], usual: "Bukan jarak ulang: sebelum 2 minggu bengkak belum tenang.", source: "Konsensus Australia dan Selandia Baru 2020 (PMC7497045): touch-up mulai 2 minggu, sumbatan sampai 72 jam" },
  skin_booster: { label: "Skin booster, DNA salmon", minDays: 14, telepon: [1], kontrol: [], usual: "Biasanya 2 sampai 4 minggu di seri pertama. Brosur produk lebih utama.", source: "Klinik di Indonesia: seri pertama tiap 2 sampai 4 minggu; brosur produk lebih utama" },
  injection_other: { label: "Suntik lain", minDays: null, telepon: [], kontrol: [], usual: "Tidak ada angka umum. Ikuti brosur produk.", source: null },
  infusion: { label: "Infus", minDays: null, telepon: [], kontrol: [], usual: "Sengaja tanpa angka, supaya tidak terbaca sebagai anjuran.", source: null },
  threads: { label: "Tanam benang", minDays: null, telepon: [], kontrol: [7, 30], usual: "Ikuti brosur benang.", source: "Standar tanam benang (PMC12855474): rasa tertarik 1 minggu, lekukan 1 bulan" },
};
export const momentsOf = (p: Pick<Proposal, "telepon" | "kontrol">): Moment[] => [...p.telepon.map((day) => ({ day, by: "telepon" as const })), ...p.kontrol.map((day) => ({ day, by: "kontrol" as const }))];

const LASER: Sort[] = ["laser_toning", "ipl_face", "hair_face", "hair_body", "laser_other"];
const BY_CATEGORY: Record<string, Sort[]> = {
  facial: ["facial"], body_treatment: ["body"], peeling_chemical: ["peel_light", "peel_medium"], microneedling: ["microneedling"], laser_non_ablative: LASER, laser_ablative: ["laser_ablative"], toxin: ["toxin"], filler: ["filler"],
  injection: ["skin_booster", "injection_other"], infusion: ["infusion"], threads: ["threads"],
};
/** The sorts a service can be, by its category and devices; one of them only when nothing has to be chosen. The name is never used to guess. */
export function sortsOf(category: string | null, devices: readonly string[]): readonly Sort[] {
  if (category === null || category === "laser_non_ablative" || category === "body_treatment" || category === "facial") {
    if (devices.includes("hifu")) return ["hifu"];
    if (devices.includes("rf")) return ["rf"];
    if (category !== "facial" && devices.includes("ipl")) return ["ipl_face", "hair_face", "hair_body"];
  }
  return (category && BY_CATEGORY[category]) || SORTS;
}

/** Days between two different treatments, as the doctor reads them. `pairs` are the kinds of pair_kind() in 0344, "done before>planned now". */
type PairLine = { code: string; before: string; after: string; days: number; basis: string; pairs: readonly string[] };
const cross = (before: readonly string[], after: readonly string[]) => before.flatMap((b) => after.map((a) => `${b}>${a}`));
const ALL = ["filler", "toxin", "threads", "rf", "hifu", "light", "heavy", "booster", "facial"];
export const PAIR_LINES: readonly PairLine[] = [
  { code: "filler_skin", before: "Filler", after: "Laser, IPL, peeling, microneedling, skin booster", days: 28, basis: "Konsensus 2020: 2 sampai 4 minggu. ZAP: 1 bulan", pairs: cross(["filler"], ["light", "heavy", "booster"]) },
  { code: "filler_facial", before: "Filler", after: "Facial", days: 14, basis: "Konsensus 2020: jangan dipijat 2 minggu", pairs: ["filler>facial"] },
  { code: "filler_heat", before: "Filler", after: "RF, HIFU", days: 56, basis: "8 sampai 12 minggu (PMC7211299). Sumber lain lebih pendek", pairs: cross(["filler"], ["rf", "hifu"]) },
  { code: "toxin_skin", before: "Botox", after: "Laser, IPL, RF, HIFU, peeling, microneedling, facial", days: 1, basis: "Konsensus 2020: 1 hari", pairs: cross(["toxin"], ["light", "heavy", "rf", "hifu", "facial"]) },
  { code: "toxin_threads", before: "Botox", after: "Tanam benang", days: 14, basis: "2 minggu (PMC7211299)", pairs: ["toxin>threads"] },
  { code: "threads_filler", before: "Tanam benang", after: "Filler", days: 14, basis: "2 minggu (PMC7211299)", pairs: ["threads>filler"] },
  { code: "threads_skin", before: "Tanam benang", after: "Laser, IPL, peeling, microneedling, skin booster", days: 28, basis: "2 sampai 4 minggu (PMC7211299). ZAP: 1 bulan", pairs: cross(["threads"], ["light", "heavy", "booster"]) },
  { code: "threads_heat", before: "Tanam benang", after: "RF, HIFU", days: 56, basis: "8 sampai 12 minggu (PMC7211299)", pairs: cross(["threads"], ["rf", "hifu"]) },
  { code: "heat_threads", before: "RF, HIFU", after: "Tanam benang", days: 42, basis: "6 sampai 8 minggu (PMC7211299)", pairs: cross(["rf", "hifu"], ["threads"]) },
  { code: "hifu_skin", before: "HIFU", after: "Laser, IPL, peeling, microneedling, skin booster", days: 28, basis: "ZAP: 1 bulan", pairs: cross(["hifu"], ["light", "heavy", "booster"]) },
  { code: "heat_filler", before: "RF, HIFU", after: "Filler", days: 14, basis: "1 sampai 2 minggu (PMID 27100962)", pairs: cross(["rf", "hifu"], ["filler"]) },
  { code: "light_light", before: "Peeling ringan, microneedling, laser tanpa luka, IPL", after: "Salah satunya yang lain, skin booster", days: 14, basis: "ZAP: 2 minggu", pairs: cross(["light"], ["light", "booster"]) },
  { code: "light_facial", before: "Peeling ringan, microneedling, laser tanpa luka, IPL", after: "Facial", days: 7, basis: "Perkiraan dari masa pulih kulit", pairs: ["light>facial"] },
  { code: "light_inject", before: "Peeling ringan, microneedling, laser tanpa luka, IPL", after: "Filler, botox, tanam benang", days: 7, basis: "1 sampai 2 minggu (PMID 27100962)", pairs: cross(["light"], ["filler", "toxin", "threads"]) },
  { code: "heavy_all", before: "Laser ablatif, peeling sedang", after: "Tindakan apa pun di kulit itu", days: 28, basis: "ZAP untuk laser ablatif: 1 bulan. Peeling sedang: perkiraan", pairs: cross(["heavy"], ALL) },
];
/** The pairs to store from the days beside each line; a line without days is off. */
export const pairsFrom = (days: Record<string, number | null>): Record<string, number> => Object.fromEntries(PAIR_LINES.flatMap((l) => (days[l.code] ? l.pairs.map((p) => [p, days[l.code]!] as const) : [])));
/** The days of a line in a stored set (every pair of a line is written with the same days). */
export const lineDays = (l: PairLine, pairs: Record<string, number>): number | null => pairs[l.pairs[0]] ?? null;
export const PAIRS_SOURCE = "Usulan Angka Awal Klinis: konsensus 2020 (PMC7497045), PMID 27100962, tanam benang 2020 (PMC7211299, benang cone), halaman ZAP. Manual alat dan brosur produk lebih utama.";

export const KIT_PROPOSAL = {
  place: "Ruang tindakan",
  contents: `Adrenalin (epinefrin) injeksi 1 mg/mL: 4 ampul
Deksametason injeksi 5 mg/mL: 2 ampul
Antihistamin injeksi: 2 ampul
Salbutamol cairan inhalasi 1 mg/mL: 4 buah, dengan nebulizer
NaCl 0,9% infus 500 mL: 2 botol
Ringer laktat infus 500 mL: 2 botol
Glukosa 40%: 2 flakon
Infus set 2, kanula infus 3 ukuran
Spuit 1 mL dan 3 mL dengan jarum: 10 buah
Oksigen dengan masker
Ambu bag dan orofaringeal airway (3 ukuran)
Tensimeter dan oksimeter
Sarung tangan, plester, kasa
Kartu "Bila Terjadi Reaksi" dan nomor IGD terdekat`,
} as const;
/** Days between the confirmation and the day a treatment waits for its written delegation. */
export const HOLD_AFTER_DAYS = 14;

export type RescueKind = "own" | "hospital" | "not_offered";
export type Rescue = { kind: RescueKind; product?: string; license_no?: string; hospital?: string; phone?: string; minutes?: number; asked_on?: string; contact?: string; at: string; by: string; due: boolean };
export type RescueInput = { kind: "own"; product: string; license_no: string } | { kind: "hospital"; hospital: string; phone: string; minutes: number; asked_on: string; contact: string } | { kind: "not_offered" };
export type ValueRule = { id: string; min_days: number | null; moments: Moment[]; source: string | null; effective_from: string; confirmed_at: string; confirmed_by: string; here: boolean };
export type ValueService = { item_id: string; name: string; category: string | null; devices: string[]; aftercare: boolean; sort: Sort | null; rule: ValueRule | null };
export type ClinicalValues = {
  today: string; branch: string; seen: string; licensed: boolean; adopted: { at: string; by: string } | null; services: ValueService[];
  pairs: { pairs: Record<string, number>; at: string; by: string; here: boolean } | null; kit: { place: string; contents: string } | null; rescue: Rescue | null; hold_from: string | null; papers: { staff: number; kinds: number };
};
export type ServiceRow = { item_id: string; sort: Sort; min_days: number | null; moments: Moment[]; source: string | null };
export type AdoptInput = { seen: string; services: ServiceRow[]; pairs?: Record<string, number>; pairs_source?: string; kit?: { place: string; contents: string }; rescue?: RescueInput; hold_from?: string };
/** Per branch: what the clinic has not confirmed yet. `rescue`: none (no filler), missing, due (older than six months) or the answer. */
export type ValuesOpen = { branch_id: string; branch: string; services: number; without: number; adopted: boolean; newer: number; rescue: "none" | "missing" | "due" | RescueKind; kit_never: boolean };
/** The lines on the home of the responsible doctor and of the Owner while something of a branch is open; nothing when all of it is answered. */
export function openLines(o: ValuesOpen): { key: string; text: string; href: string }[] {
  if (o.services === 0) return [];
  const out: { key: string; text: string; href: string }[] = [];
  const add = (key: string, text: string, href = "/layanan/angka-awal") => out.push({ key, text, href });
  if (o.newer > 0) add("newer", "Angka klinik dari dokter cabang lain belum dipakai di cabang ini.");
  else if (o.without === o.services) add("numbers", "Angka awal klinis belum dikonfirmasi. Peringatan jarak dan telepon pasien belum jalan.");
  else if (o.without > 0) add("numbers", `${o.without} layanan belum punya angka jarak yang dikonfirmasi.`);
  else if (!o.adopted) add("numbers", "Jarak antar tindakan dan saran untuk pasien hamil belum dikonfirmasi.");
  if (o.rescue === "missing") add("rescue", "Penawar filler belum dijawab: ada di klinik, atau ke rumah sakit mana.");
  if (o.rescue === "due") add("rescue", "Jawaban penawar filler sudah lebih dari 6 bulan. Tanyakan lagi.");
  if (o.rescue === "not_offered") add("rescue", "Klinik ini mengerjakan filler tanpa penawar dan tanpa rumah sakit rujukan.");
  if (o.kit_never) add("kit", "Kit darurat belum pernah diperiksa.", "/logbook?tab=emergency_kit");
  return out;
}
