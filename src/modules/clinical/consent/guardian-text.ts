// What a parent or guardian signs besides the sheet for a patient under 18 (q-privacy-12, C12a). The database writes the same words into the signed text
// (consent_guardian_text, 0335); here they are shown before the signature. No server imports.
export type GuardianPaper = { name: string; document: string };
const PAPER: Record<string, string> = { ktp: "KTP", kartu_keluarga: "kartu keluarga", akta_lahir: "akta lahir", penetapan_wali: "penetapan wali" };
export function guardianText(name: string, relation: string, patient: string, papers: GuardianPaper[] | null | undefined): string {
  const seen = (papers ?? []).filter((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase()).map((p) => p.document).sort()[0];
  return `Saya, ${name.trim()}, adalah ${relation === "lainnya" ? "pendamping" : relation} dari ${patient}, yang belum berusia 18 tahun.${seen && PAPER[seen] ? ` Saya sudah menunjukkan ${PAPER[seen]}.` : ""}`
    + " Saya berhak mewakilinya dan sudah mendapat penjelasan bersama anak. Anak juga sudah diberi kesempatan bertanya dan menyampaikan pendapatnya.";
}
