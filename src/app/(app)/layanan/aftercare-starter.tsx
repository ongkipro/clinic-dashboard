"use client";
// "Pakai contoh teks" beside "Petunjuk setelah tindakan" (C8): offered while the field is empty, per category, always as a draft. The patient takes this text home, so
// it cannot be saved while the draft line stands (outsideLimits).
import { FileText } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { FIELD_HINT } from "../../../components/ui/form-styles";
import { clearDraftMark, isDraftText } from "../../../lib/draft-text";
import { aftercareStarter } from "../../../modules/catalog/service/aftercare-starters";

export function AftercareStarter({ category, value, onChange }: { category: string; value: string; onChange: (text: string) => void }) {
  const starter = aftercareStarter(category);
  if (!value.trim()) return starter && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(starter)}><FileText aria-hidden="true" /> Pakai Contoh Teks</Button>
      <span className={FIELD_HINT}>Draf sesuai kategori layanan ini, untuk diperiksa dokter penanggung jawab.</span>
    </div>
  );
  return isDraftText(value) && (
    <div role="note" className="grid min-w-0 justify-items-start gap-2 rounded-lg border border-warning/25 bg-warning-soft/40 px-3 py-2 text-sm text-foreground">
      <p className="m-0">Teks ini masih draf dan belum bisa disimpan. Pasien membawa pulang tulisan ini, jadi periksa isinya bersama dokter penanggung jawab.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(clearDraftMark(value))}>Sudah Diperiksa, Hapus Tanda Draf</Button>
    </div>
  );
}
