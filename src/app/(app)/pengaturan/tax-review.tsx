// LEDGER-21 (P01): the services and packages a clinic sells as exempt from VAT, to be looked at before it becomes PKP, whatever their
// stored reason says: from the start date an exempt item charges no VAT. Shown in the Profil Pajak form once PKP is chosen and beside the
// status of a PKP clinic. Only a list with links; the category changes in Master Layanan or Katalog, as a new version.
import Link from "next/link";
import { Disclosure } from "../../../components/ui/disclosure";
import { splitBasis } from "../../../modules/tax/start";

export type ExemptItem = { id: string; name: string; basis: string; service: boolean };

export function TaxReview({ items }: { items: ExemptItem[] }) {
  if (items.length === 0) return <p className="m-0 text-sm text-muted-foreground">Tidak ada layanan atau paket yang ditandai bebas PPN.</p>;
  return (
    <div className="grid min-w-0 gap-1">
      <p className="m-0 text-sm font-medium text-warning [overflow-wrap:anywhere]">{`${items.length} layanan atau paket ditandai bebas PPN. Tinjau dasar dan penanggung jawabnya sebelum tanggal mulai PKP.`}</p>
      <Disclosure summary="Lihat daftarnya" count={items.length}>
        <ul aria-label="Layanan bebas PPN" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {items.map((i) => (
            <li key={i.id} className="grid min-w-0 gap-0.5 py-2">
              <Link href={`/${i.service ? "layanan" : "katalog"}/${i.id}`} className="text-sm font-medium text-primary underline underline-offset-2 [overflow-wrap:anywhere]">{i.name}</Link>
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Dasar: ${i.basis}`}{!splitBasis(i.basis).by && <strong className="font-medium text-warning"> Belum ada penanggung jawab.</strong>}</span>
            </li>
          ))}
        </ul>
      </Disclosure>
    </div>
  );
}
