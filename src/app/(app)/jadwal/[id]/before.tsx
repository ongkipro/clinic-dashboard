// Petunjuk sebelum tindakan on a standing appointment: the clinic's reviewed text, to copy into a chat or to print. Nothing is sent from here, and the
// copied text does not name the treatment (PRIV-15).
import { Printer } from "lucide-react";
import Link from "next/link";
import { FormSection } from "../../../../components/templates/form-page";
import { buttonVariants } from "../../../../components/ui/button";
import { CopyText } from "../../../../components/ui/copy-text";
import { type BeforeCare, beforeFrom, MEDICINE_LINE } from "../../../../modules/catalog/service/before-care";
import { dateText } from "../labels";

export const beforeWhen = (day: string, days: number | null) => {
  const from = beforeFrom(day, days);
  return from ? `Mulai ${dateText(from)}, ${days} hari sebelum tindakan.` : null;
};
export const BEFORE_LATE = "Tanggal mulainya sudah lewat. Tanyakan ke dokter atau perawat sebelum pasien datang.";
export const beforeMessage = (b: BeforeCare, day: string) =>
  [`Petunjuk dari ${b.clinic} untuk kedatangan Anda ${dateText(day)}.`, [beforeWhen(day, b.days), b.text].filter(Boolean).join("\n"), MEDICINE_LINE].join("\n\n");

export function BeforeCard({ id, b, day, late }: { id: string; b: BeforeCare; day: string; late: boolean }) { // late: the first day of the text is already past
  return (
    <FormSection id="sebelum" title="Petunjuk sebelum tindakan" stacked>
      {beforeWhen(day, b.days) && <p className="m-0 text-sm font-medium">{beforeWhen(day, b.days)}</p>}
      {late && <p data-slot="before-late" role="note" className="m-0 text-sm text-warning">{BEFORE_LATE}</p>}
      <p className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{b.text}</p>
      <p className="m-0 text-sm">{MEDICINE_LINE}</p>
      <div className="flex min-w-0 flex-wrap items-start gap-2">
        <CopyText text={beforeMessage(b, day)} name="petunjuk sebelum tindakan" />
        <Link href={`/jadwal/${id}/sebelum`} className={`${buttonVariants({ variant: "outline" })} no-underline`}><Printer aria-hidden="true" />Cetak</Link>
      </div>
    </FormSection>
  );
}
