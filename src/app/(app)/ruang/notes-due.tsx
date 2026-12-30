// On Ruang: unsigned notes banner alone, kept separate from record-sections.tsx so the list page doesn't bundle visit-detail forms.
import "server-only";
import { ChevronDown, Clock } from "lucide-react";
import Link from "next/link";
import { Button } from "../../../components/ui/button";
import { notesDue } from "../../../modules/treatment/record";
import { CLINICAL_CONTROL } from "./labels";
import { own } from "./own";
import { moment } from "./record-text";

/** On Ruang: the reader's own finished treatments whose note still waits for a signature: one line with the count, the links once it is opened. */
export async function NotesDue() {
  const due = await own("notes-due", (db) => notesDue(db));
  if (!due || due.length === 0) return null;
  return (
    <details aria-label="Catatan yang menunggu tanda tangan" className="group/due min-w-0 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 px-4 text-sm [overflow-wrap:anywhere]">
      <summary className="flex min-h-[var(--target-clinical)] cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
        <Clock aria-hidden="true" className="size-4 shrink-0 text-warning" />
        <span className="min-w-0 flex-1">{`${due.length} catatan tindakan menunggu tanda tangan Anda`}</span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 transition-transform duration-[var(--dur-press)] group-open/due:rotate-180 motion-reduce:transition-none" />
      </summary>
      <Button asChild variant="outline" className={CLINICAL_CONTROL}><Link href="/ruang/catatan" prefetch={false} className="no-underline">Baca dan Tanda Tangani</Link></Button>
      <ul className="m-0 grid min-w-0 list-none gap-x-6 p-0 pb-2 @t4/page:grid-cols-2">
        {due.map((d) => <li key={d.execution_id}><Link href={`/ruang/${d.visit_id}`} prefetch={false} className="inline-flex min-h-[var(--target-clinical)] items-center underline underline-offset-2">{`${d.patient_name}, ${d.treatment}, ${moment(d.finished_at, d.timezone ?? "Asia/Jakarta")}`}</Link></li>)}
      </ul>
    </details>
  );
}
