// The words of "Obat yang sedang dipakai" (ACCESS-02, 0248). Pure. "Not asked", "does not know" and "takes nothing" are three different answers.
import type { Medicines } from "../../../modules/clinical/intake/medicines";
import { dayAt } from "../branch-time";
import { answerOf, isNotKnown } from "./safety";
import { isNegated } from "./labels";

export type MedicineLine = { text: string; tone: "note" | "ask" | "plain" };

export function medicineLines(m: Medicines, now: string = new Date().toISOString(), tz = "Asia/Jakarta"): MedicineLine[] {
  const day = (iso: string) => dayAt(iso, tz);
  const out: MedicineLine[] = [];
  const today = day(now);
  const said = (answer: "yes" | "no" | "unknown" | "", value: string | null, by: string, at: string) => {
    if (answer === "unknown") out.push({ text: `Pasien tidak tahu obat yang dipakainya (${by}, ${day(at)}). Tanyakan lagi.`, tone: "ask" });
    else if (answer === "no") out.push({ text: `${m.prescribed.length ? "Tidak memakai obat lain" : "Tidak memakai obat"} (${by}, ${day(at)})`, tone: "plain" });
    else out.push({ text: `${value?.trim() || "Memakai obat, namanya belum ditulis"} (${by}, ${day(at)})`, tone: "note" });
  };
  const { told: t, told_doctor: d } = m;
  if (d) said(d.answer, d.note, "kata pasien ke dokter", d.at);
  if (t) said(isNotKnown(t.value) ? "unknown" : answerOf("medication", t.value) === "no" || isNegated(t.value) ? "no" : "yes", t.value, "catatan Beauty Consultant", t.at);
  for (const p of m.prescribed) out.push({ text: `${p.name}, ${p.signa} (${day(p.signed_at) === today ? "resep klinik hari ini" : `resep klinik, ${day(p.signed_at)}`})`, tone: "note" });
  if (!d && !t) out.push({ text: "Obat lain yang dipakai pasien belum tercatat. Tanyakan ke pasien.", tone: "ask" });
  return out;
}
