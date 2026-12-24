// The medicine part of a PO (STOCK-29, 0234): the supplier's licence and the pharmacist's signature on what the PO says now. Before the start
// date of the branch it says what is still missing and blocks nothing.
import Link from "next/link";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { RenderedContext } from "../../../../../modules/org/context/context";
import type { PoDetail } from "../../../../../modules/purchasing/payables/payables";
import type { PoFacts } from "../../../../../modules/purchasing/rules/rules";
import { card, factLink, muted } from "../../frame";
import { date } from "../../labels";
import { SignForm } from "../../rules-forms";

export function MedicinePanel({ ctx, po, f, role }: { ctx: RenderedContext; po: PoDetail; f: PoFacts; role: string }) {
  if (!f.medicine || po.state === "cancelled") return null;
  const sig = f.signature;
  const signed = !!sig?.current;
  const draft = po.state === "draft";
  if (!draft) return signed ? <p className={muted}>{`Surat pesanan ditandatangani ${sig.name} (SIPA ${sig.sipa}) pada ${date(sig.at)}.`}</p> : null;
  return (
    <section aria-label="Surat pesanan obat" className={card}>
      <h2 className="m-0 flex min-w-0 flex-wrap items-center gap-2 text-base font-semibold text-foreground">Surat pesanan obat <StatusBadge tone={signed ? "success" : "warning"}>{signed ? "Ditandatangani" : "Belum ditandatangani"}</StatusBadge></h2>
      <p className={muted}>{f.rules_on ? "PO ini berisi obat. PO dikirim setelah Apoteker cabang ini menandatanganinya, ke pemasok yang izinnya masih berlaku." : "PO ini berisi obat. Tanda tangan Apoteker belum diwajibkan di cabang ini, tetapi sudah dapat diisi."}</p>
      {f.cash ? <p className="m-0 text-sm text-destructive">Obat tidak boleh dibeli lewat Pembelian Tunai. Batalkan PO ini, lalu buat PO ke pemasok obat yang berizin.</p>
        : !f.licensed && <p className="m-0 text-sm text-foreground">Izin atau sertifikat pemasok ini belum dicatat atau sudah habis. <Link href={`/pembelian/pemasok/${po.supplier_id}`} className={factLink}>Buka data pemasok</Link></p>}
      {signed ? <p className={muted}>{`${sig.name}, SIPA ${sig.sipa}, ${date(sig.at)}. Bila isi PO diubah, tanda tangannya perlu diulang.`}</p>
        : <>
          {sig && <p className={muted}>PO ini diubah setelah ditandatangani, jadi perlu ditandatangani lagi.</p>}
          {!f.cash && (role !== "pharmacist" ? <p className={muted}>Apoteker cabang ini menandatanganinya dari halaman ini.</p>
            : f.sipa ? <SignForm ctx={ctx} po={po.id} version={f.version} sipa={f.sipa} />
            : <p className="m-0 text-sm text-foreground">SIPA Anda di cabang ini belum terverifikasi atau sudah habis masa berlakunya, jadi belum dapat menandatangani.</p>)}
        </>}
    </section>
  );
}
