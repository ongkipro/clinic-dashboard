// Why a finished treatment is not commission yet (MF-4, commission_treatment_stand of 0511), in the words of the person who did it. Pure.
import type { MyTreatment, Stand } from "../../../../modules/commission/commission";

// [what it is, what happens now]. The order is the order of the page: what comes by itself first, what somebody must do next, what stays out last.
export const WHY: Record<string, [string, string]> = {
  unpaid: ["Tagihan belum lunas", "Masuk sendiri setelah tagihannya lunas."],
  unbilled: ["Belum ditagih", "Masuk setelah kasir menagihnya dan pasien membayar."],
  session_open: ["Sesi paket belum tercatat terpakai", "Masuk setelah sesinya tercatat terpakai."],
  moving: ["Pelaksana baru dikoreksi", "Rekam medis sudah menyebut Anda. Komisinya pindah setelah Koreksi Pelaksana disetujui."],
  no_rule: ["Belum ada aturan komisi", "Belum ada persentase atau nominal untuk tindakan ini dan peran Anda."],
  other: ["Belum dihitung", "Tekan Tanyakan supaya diperiksa."],
  taken_back: ["Uangnya sudah dikembalikan", "Komisinya ditarik lagi karena uang pasien dikembalikan."],
  session_reversed: ["Sesi paket dikoreksi", "Sesi ini tidak dihitung lagi."],
  free: ["Gratis untuk pasien", "Tidak ada uang masuk, jadi tidak ada komisi."],
  excluded: ["Tanpa komisi", "Tindakan ini memang tidak memberi komisi."],
};
export const why = (s: Stand) => (s.counted ? null : WHY[s.why] ?? WHY.other);

export type Waiting = { key: string; title: string; note: string; rows: (MyTreatment & { counted: false })[] };
/** The treatments not counted yet, per reason in the order of WHY. */
export function waiting(all: readonly MyTreatment[]): Waiting[] {
  const rows = all.filter((t): t is MyTreatment & { counted: false } => !t.counted);
  return Object.entries(WHY).map(([key, [title, note]]) => ({ key, title, note, rows: rows.filter((r) => (r.why in WHY ? r.why : "other") === key) })).filter((g) => g.rows.length > 0);
}
export type PerTreatment = { name: string; done: number; counted: number; amount: number };
/** What was done in the month per treatment, most often first. */
export function perTreatment(all: readonly MyTreatment[]): PerTreatment[] {
  const by = new Map<string, PerTreatment>();
  for (const t of all) {
    const x = by.get(t.name) ?? { name: t.name, done: 0, counted: 0, amount: 0 };
    x.done += 1;
    if (t.counted) { x.counted += 1; x.amount += Number(t.amount); }
    by.set(t.name, x);
  }
  return [...by.values()].sort((a, b) => b.done - a.done || a.name.localeCompare(b.name, "id"));
}
