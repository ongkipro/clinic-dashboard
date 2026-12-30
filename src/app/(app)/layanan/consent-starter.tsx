"use client";
// The starting text for a service's consent explanation (N12): offered while the field is empty, per category, always as a draft. The patient
// signs this text word for word, so it cannot be saved before every open part is written and the draft line is gone (outsideLimits).
import { FileText } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { blanksIn, clearDraftMark, isDraftText } from "../../../lib/draft-text";
import { consentStarter, missingLines, needsOwnText } from "../../../modules/catalog/service/consent-starters";

export function ConsentStarter({ category, reason, value, onChange }: { category: string; reason: string; value: string; onChange: (text: string) => void }) {
  const starter = consentStarter(category, reason);
  if (!value.trim()) return !category ? <p className={FIELD_HINT}>Pilih kategori di bagian Umum untuk mendapat teks awal.</p> : starter && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(starter)}><FileText aria-hidden="true" /> Pakai Teks Awal</Button>
      <span className={FIELD_HINT}>Draf sesuai kategori layanan ini, untuk diperiksa dokter penanggung jawab.</span>
      {needsOwnText(category) && <Notice tone="todo" className="basis-full">Layanan ini berisiko dan belum punya teks sendiri. Pasien menandatangani kalimat umum yang tidak menyebut risikonya.</Notice>}
    </div>
  );
  const blanks = blanksIn(value);
  // UU 17/2023 Pasal 293: a text of the clinic's own that names no reason, no risk of the alternatives or no consequence of not doing it.
  const missing = needsOwnText(category) && !isDraftText(value) ? missingLines(value, reason) : [];
  if (missing.length) return <Notice tone="todo">{`Teks ini belum menyebut: ${missing.join(", ")}. Tambahkan barisnya, contoh: "${missing[missing.length - 1]}: …".`}</Notice>;
  if (!blanks.length && !isDraftText(value)) return null;
  return (
    <Notice tone="todo">
      <div className="grid min-w-0 justify-items-start gap-2 font-normal text-foreground">
        <p className="m-0">Teks ini masih draf dan belum bisa disimpan. Pasien akan menandatangani tulisan ini apa adanya, jadi periksa isinya bersama dokter penanggung jawab.</p>
        {blanks.length > 0 && <p className="m-0 [overflow-wrap:anywhere]">Belum ditulis: {[...new Set(blanks)].join(", ")}.</p>}
        {isDraftText(value) && <Button type="button" variant="outline" size="sm" onClick={() => onChange(clearDraftMark(value))}>Sudah Diperiksa, Hapus Tanda Draf</Button>}
      </div>
    </Notice>
  );
}
