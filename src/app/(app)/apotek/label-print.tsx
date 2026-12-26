// The etiket of one dispensing on its own page (Rincian Penyerahan): shown in print only. White for a medicine to swallow, "OBAT LUAR" for
// external use (the blue label). What the responsible pharmacist wants on it besides this is an open question (FUTURE-CHANGES, etiket).
import type { DispensingDetail } from "../../../modules/pharmacy/pharmacy";
import { LabelStickers } from "./label-stickers";
import { type LabelHead, labelText } from "./label-text";

export function LabelPrint({ d, head, storage, opened }: { d: DispensingDetail; head: LabelHead; opened?: number | null; storage?: "ruang" | "sejuk" | "dingin" | null }) {
  return <LabelStickers labels={[labelText(d, head, storage, opened)]} />;
}
