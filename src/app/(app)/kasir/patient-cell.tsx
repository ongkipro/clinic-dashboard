// Patient/anonymous cell of a Kasir invoice row: kept separate from frame.tsx so client InvoiceTable doesn't pull ListPage and AskBranch.
import { ShoppingBag } from "lucide-react";
import { ItemCell, PersonCell } from "../../../components/templates/person";

/** Whose bill or payment a row is. A sale without a patient keeps the same place and height. */
export function PatientCell({ p, href }: { p: { name: string | null; mrn: string } | null; href?: string }) {
  // In a table a name breaks between its words, never inside one, and the avatar gives way on a narrow tablet so the last column stays in view.
  if (p) return <span className="grid min-w-0 @min-[28rem]:min-w-22 @min-[28rem]:@max-[40rem]:[&_[data-slot=avatar]]:hidden [&_*]:[overflow-wrap:break-word]"><PersonCell name={p.name ?? "Pasien"} detail={<span className="whitespace-nowrap">{p.mrn}</span>} href={href} /></span>;
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span aria-hidden="true" className="grid @min-[28rem]:@max-[40rem]:hidden size-[min(2rem,44px)] shrink-0 place-items-center rounded-full border border-border bg-muted text-foreground [&_svg]:size-4"><ShoppingBag /></span>
      <span className="grid min-w-0 [&_*]:[overflow-wrap:break-word]"><ItemCell name="Penjualan langsung" code={<span className="whitespace-nowrap">Tanpa pasien</span>} href={href} /></span>
    </span>
  );
}
