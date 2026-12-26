// A promo text for WhatsApp is warned about, never refused (q-privacy-15): whether Permenkes 1787/2010 also covers a message to a patient who
// agreed is not settled, so the clinic decides. The same word list as the site (rules.ts), which does refuse.
import { hasStopLine, STOP_LINE } from "./promotion";
import { checkText, RULE_LABEL } from "./rules";

export function promoWarnings(body: string): string[] {
  // "promo" in the instruction to stop is not a promotion; every other word is still read
  const text = body.replace(STOP_LINE, (m) => m.replace(/promo(si)?/gi, ""));
  const found = checkText("body", text).filter((v) => v.rule !== "harga_di_teks").map((v) => `${RULE_LABEL[v.rule]}: “${v.match.trim()}”`);
  return [...found, ...(hasStopLine(body) ? [] : ["Belum ada petunjuk bagi pasien untuk berhenti, misalnya “Balas BERHENTI”"])];
}
