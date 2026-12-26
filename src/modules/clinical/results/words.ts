// The words of Hasil Perawatan (CF-11), shared by the pages, the forms and the picture itself.
export type Place = "social" | "website" | "print";
export const PLACES: Record<Place, string> = { social: "Media sosial klinik", website: "Website klinik", print: "Cetakan klinik" };
export type Closed = "stopped" | "withdrawn" | "ended" | "photo_gone" | "area_unknown" | "intimate" | "under_age";
/** Why a stored picture is no longer shown. */
export const CLOSED: Record<Closed, string> = {
  stopped: "Dihentikan", withdrawn: "Izin publikasi dicabut", ended: "Masa izin sudah lewat", photo_gone: "Fotonya sudah dihapus", area_unknown: "Area fotonya belum ditandai",
  intimate: "Fotonya area pribadi", under_age: "Pasien di bawah 18 tahun",
};
/** Why this pair stays on the patient's own screen. */
export const BARRIER: Partial<Record<Closed, string>> = {
  photo_gone: "Salah satu foto tidak ada lagi. Pilih foto lain.",
  area_unknown: "Tandai dulu apa yang terlihat di kedua foto (wajah atau badan) di Foto & Bandingkan.",
  intimate: "Foto area pribadi hanya untuk rekam medis dan tidak pernah dijadikan contoh.",
  under_age: "Pasien berusia di bawah 18 tahun di foto ini. Gambarnya hanya untuk dilihat pasien dan walinya sekarang, tidak disimpan.",
};
export type Use = { id: string; place: Place; note: string; on: string; by: string; down_on: string | null; down_by: string | null };
export type ResultPicture = {
  id: string; item_id: string; treatment: string; before_on: string; after_on: string; eyes_covered: boolean; places: Place[]; ends_on: string; width: number; height: number; closed: Closed | null; made_on: string;
};
export type OwnPicture = ResultPicture & { made_by: string; uses: Use[] };
export type ResultPage = {
  patient: { name: string; mrn: string }; clinic: string; today: string; consent: boolean; barrier: Closed | null; /** Photo to the day it shows. */ days: Record<string, string>;
  treatments: { id: string; name: string }[]; pictures: OwnPicture[];
};
export type Hanging = { use_id: string; patient_id: string; treatment: string; place: Place; note: string; on: string; closed: Closed };
export type Shown = { download: boolean; open: ResultPicture[]; down: Hanging[] };

/** The cards of Boleh Ditunjukkan: one group for each treatment, in the order the database gave. */
export function byTreatment(list: ResultPicture[]): { id: string; name: string; pictures: ResultPicture[] }[] {
  const out = new Map<string, { id: string; name: string; pictures: ResultPicture[] }>();
  for (const p of list) (out.get(p.item_id) ?? out.set(p.item_id, { id: p.item_id, name: p.treatment, pictures: [] }).get(p.item_id)!).pictures.push(p);
  return [...out.values()];
}
