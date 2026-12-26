// The fixed questions of a follow-up call, in the order they are asked, and how urgent a "ya" is. PROVISIONAL until the responsible doctor confirms them
// (rulebook 113, 139). followup_call_questions() (0258) holds the same list and decides; tests/treatment/intervals.test.ts keeps the two equal.
import type { Triage } from "../clinical/complaints/complaints";
export const QUESTIONS: readonly { code: string; triage: Triage; label: string }[] = [
  { code: "napas", triage: "merah", label: "Sulit bernapas, menelan atau berbicara, atau wajah atau lidah bengkak" },
  { code: "sadar", triage: "merah", label: "Pingsan, kejang, bingung, lemah satu sisi, atau sakit kepala hebat mendadak" },
  { code: "pandangan", triage: "merah", label: "Pandangan terganggu (kabur, gelap atau hilang)" },
  { code: "baal", triage: "merah", label: "Baal atau kulit pucat, kebiruan, menghitam, atau nyeri yang makin hebat" },
  { code: "demam", triage: "merah", label: "Demam dengan kemerahan yang cepat meluas" },
  { code: "luka", triage: "kuning", label: "Lepuh, nanah, atau nyeri dan bengkak yang memburuk" },
  { code: "lain", triage: "hijau", label: "Keluhan lain atau pertanyaan untuk dokter" },
];
