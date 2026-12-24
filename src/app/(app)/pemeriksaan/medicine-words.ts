// The words of "Obat yang sedang dipakai" (ACCESS-02, 0248). Pure. "Not asked", "does not know" and "takes nothing" are three different answers.
import type { Medicines } from "../../../modules/clinical/intake/medicines";
import { answerOf, isNotKnown } from "./safety";
import { isNegated } from "./labels";

export type MedicineLine = { text: string; tone: "note" | "ask" | "plain" };
const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" }).format(new Date(iso));

export function medicineLines(m: Medicines): MedicineLine[] {
  const out: MedicineLine[] = [];
  const said = (answer: "yes" | "no" | "unknown" | "", value: string | null, by: string, at: string) => {
    if (answer === "unknown") out.push({ text: `Pasien tidak tahu obat yang dipakainya (${by}, ${day(at)}). Tanyakan lagi.`, tone: "ask" });
    else if (answer === "no") out.push({ text: `Tidak memakai obat (${by}, ${day(at)})`, tone: "plain" });
    else out.push({ text: `${value?.trim() || "Memakai obat, namanya belum ditulis"} (${by}, ${day(at)})`, tone: "note" });
  };
  const { told: t, told_doctor: d } = m;
  if (d) said(d.answer, d.note, "kata pasien ke dokter", d.at);
  if (t) said(isNotKnown(t.value) ? "unknown" : answerOf("medication", t.value) === "no" || isNegated(t.value) ? "no" : "yes", t.value, "catatan Beauty Consultant", t.at);
  for (const p of m.prescribed) out.push({ text: `${p.name}, ${p.signa} (resep klinik, ${day(p.signed_at)})`, tone: "note" });
  if (!d && !t) out.push({ text: "Obat dari luar klinik belum tercatat. Tanyakan ke pasien.", tone: "ask" });
  return out;
}
