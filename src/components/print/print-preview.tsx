// An A4 document on its own page: the sheet on a quiet ground, and what to do before and after printing under it, beside it from t4, where both have room (ADAPTIVE.md section
// 14: a sheet keeps its paper size, the page keeps its frame). `side`: cards of the page above that list, such as papers still to fill in.
// Nothing of it is on the paper: print.css shows the PrintDocument alone.
import { FormColumns, FormGuide } from "../templates/form-page";

export function PrintPreview({ title = "Saat mencetak", items, side, children }: { title?: string; items: readonly (string | false)[]; side?: React.ReactNode; children: React.ReactNode }) {
  return (
    <FormColumns sheet side={<>{side}<FormGuide title={title} items={items.filter((x): x is string => x !== false)} /></>}>
      <div data-slot="print-ground" className="grid min-w-0 grid-cols-[minmax(0,1fr)] justify-items-center min-[700px]:rounded-[var(--radius-group)] min-[700px]:border min-[700px]:border-border min-[700px]:bg-muted/50 min-[700px]:p-6">{children}</div>
    </FormColumns>
  );
}
export const SAVE_PDF = "Untuk menyimpan sebagai PDF, pilih Simpan sebagai PDF di jendela cetak.";
