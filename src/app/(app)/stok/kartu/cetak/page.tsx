// Kartu Stok on paper (P17, rulebook 163): one product at one branch and period with its maker, form, strength and pack, and per line the date, document number, where
// it came from or went, quantity, balance, batch, expiry and staff. Never a patient. Printed by whoever may export the card; the read is written to the audit log.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../components/print/print-preview";
import { PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { NotOkState } from "../../frame";
import { date, moveName, otherSide, qty, when } from "../../labels";
import { loadCardPrint, PRINT_LIMIT } from "../../data";

const TITLE = "Kartu Stok";
export const metadata: Metadata = { title: "Cetak Kartu Stok" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
  const d = await loadCardPrint(one("item"), one("cabang"), one("dari"), one("sampai"));
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/kartu" />;
  if (d.refused) return <NotOkState d={{ kind: "forbidden", role: d.stock.role }} title={TITLE} page="/stok/kartu" />;
  const { item: i, profile: p, card, documents, from, to } = d;
  const back = `/stok/kartu?${new URLSearchParams({ item: i.id, ...(one("cabang") && { cabang: one("cabang") }), ...(from && { dari: from }), ...(to && { sampai: to }) })}`;
  const facts: [string, string][] = [["Nama", i.name], ["Bentuk sediaan", p?.form ?? "-"], ["Kekuatan", p?.strength ?? "-"], ["Isi kemasan", p?.pack_content ?? "-"], ["Produsen", p?.maker ?? "-"], ["Nomor izin edar", i.registration_no ?? "-"], ["Satuan", i.unit],
    ["Periode", `${from ? date(from) : "Awal"} sampai ${to ? date(to) : "sekarang"}`], ...(card.opening !== null ? [["Saldo sebelum periode", qty(card.opening, i.unit)] as [string, string]] : []), ["Saldo akhir", qty(card.closing, i.unit)]];
  return (
    <>
      <PageTitle title="Cetak Kartu Stok" subtitle={i.name} back={{ label: TITLE, href: back }} actionSlot={d.more ? undefined : <PrintButton />} />
      {d.more ? <p role="alert" className="m-0 text-sm text-destructive">{`Lebih dari ${PRINT_LIMIT} catatan. Pilih periode yang lebih pendek di Kartu Stok.`}</p> : (
        <PrintPreview title="Kartu ini" items={["Isinya mengikuti barang dan periode yang dipilih di Kartu Stok.", "Nama pasien tidak ikut tercetak.", SAVE_PDF]}>
      <PrintDocument clinic={d.clinic} branch={d.branch.name} title={TITLE} printedBy={d.by} printedAt={when(new Date().toISOString())}>
          <table><tbody>{facts.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>
          <table>
            <thead><tr><th scope="col">Tanggal</th><th scope="col">Nomor dokumen</th><th scope="col">Jenis, sumber atau tujuan</th><th scope="col">Jumlah</th><th scope="col">Sisa batch</th><th scope="col">Batch, kedaluwarsa</th><th scope="col">Petugas</th></tr></thead>
            <tbody>
              {card.rows.toReversed().map((m) => (
                <tr key={m.id}>
                  <td>{when(m.created_at)}</td><td>{documents[m.id]?.number ?? "-"}</td>
                  <td>{[moveName(m), documents[m.id]?.party ?? otherSide(m), m.depot].filter(Boolean).join(", ")}</td>
                  <td>{`${m.quantity > 0 ? "+" : ""}${qty(m.quantity, i.unit)}`}</td><td>{qty(m.balance_after, i.unit)}</td><td>{`${m.batch_no}, ${date(m.expiry)}`}</td><td>{m.created_by_name ?? "Sistem"}</td>
                </tr>
              ))}
              {card.rows.length === 0 && <tr><td colSpan={7}>Tidak ada stok masuk atau keluar pada periode ini.</td></tr>}
            </tbody>
          </table>
        </PrintDocument>
      </PrintPreview>
      )}
    </>
  );
}

export default function CetakKartuPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body {...props} /></Suspense></main>;
}
