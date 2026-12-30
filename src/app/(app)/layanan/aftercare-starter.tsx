"use client";
// "Pakai contoh teks" beside "Petunjuk setelah tindakan" (C8) and "Petunjuk sebelum tindakan": offered while the field is empty, per category, always as a draft. The patient takes this text home, so
// it cannot be saved while the draft line stands (outsideLimits).
import { FileText } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { Notice } from "../../../components/ui/notice";
import { clearDraftMark, isDraftText } from "../../../lib/draft-text";

/** `starter`: the text of this category, null when there is none; `given`: when the patient gets it, in the warning of a draft. */
export function AftercareStarter({ starter, given, value, onChange }: { starter: string | null; given: string; value: string; onChange: (text: string) => void }) {
  if (!value.trim()) return starter && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(starter)}><FileText aria-hidden="true" /> Pakai Contoh Teks</Button>
      <span className={FIELD_HINT}>Draf sesuai kategori layanan ini, untuk diperiksa dokter penanggung jawab.</span>
    </div>
  );
  return isDraftText(value) && (
    <Notice tone="todo">
      <div className="grid min-w-0 justify-items-start gap-2 font-normal text-foreground">
        <p className="m-0">Teks ini masih draf dan belum bisa disimpan. {given}, jadi periksa isinya bersama dokter penanggung jawab.</p>
        <Button type="button" variant="outline" size="sm" onClick={() => onChange(clearDraftMark(value))}>Sudah Diperiksa, Hapus Tanda Draf</Button>
      </div>
    </Notice>
  );
}
