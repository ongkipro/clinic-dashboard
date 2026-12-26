// The list of Bayar Minggu Ini on paper (GF-9): what to transfer, to which account, with a line for who prepared and who approved it.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { PageTitle } from "../../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../../components/ui/states";
import { when } from "../../../../stok/labels";
import { loadPayWeek } from "../../../data";
import { listQ, Main, NotOkState } from "../../../frame";
import { canSee, date, invoiceNo, rp } from "../../../labels";
import { activeAccount, lastDay, weekGroups, withinOf } from "../../pay-model";

const TITLE = "Cetak Daftar Bayar";
export const metadata: Metadata = { title: `${TITLE} · Pembelian` };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Body({ searchParams }: Props) {
  const q = await searchParams;
  const d = await loadPayWeek(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/pembelian/utang" who="utang" />;
  if (!canSee(d.p.role, "utang") || !d.due) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title={TITLE} page="/pembelian/utang" who="utang" />;
  const within = withinOf(q.dalam), last = lastDay(d.due.today, within), groups = weekGroups(d.due.invoices, d.due.today, within).filter((g) => g.lines.length > 0);
  const back = `/pembelian/utang/bayar?${new URLSearchParams({ ...(listQ(d) && { cabang: d.branch.id }), dalam: within })}`;
  return (
    <>
      <PageTitle title={TITLE} subtitle={last ? `Jatuh tempo sampai ${date(last)}` : "Semua yang belum dibayar"} back={{ label: "Bayar Minggu Ini", href: back }} actionSlot={groups.length > 0 ? <PrintButton /> : undefined} />
      {groups.length === 0 ? <BlockedState reason="Tidak ada faktur untuk dicetak" unblock="Pilih rentang jatuh tempo yang lebih panjang di Bayar Minggu Ini" /> : (
        <PrintPreview title="Sebelum transfer" items={["Daftar ini belum mencatat pembayaran. Setelah transfer, catat di Bayar Minggu Ini.", "Rekening yang belum dicatat, atau belum diperiksa orang kedua, tidak ikut tercetak.", "Faktur yang menunggu keputusan Owner tidak ikut.", SAVE_PDF]}>
          <PrintDocument clinic={d.due.clinic} branch={d.all ? "Semua cabang" : d.branch.name} title={`Daftar Bayar Pemasok, ${last ? `jatuh tempo sampai ${date(last)}` : "semua yang belum dibayar"}`}
            signatures={[{ role: "Disiapkan oleh" }, { role: "Disetujui oleh" }]} printedBy={d.due.by} printedAt={when(new Date().toISOString())}>
            <table>
              <thead><tr><th scope="col">Pemasok dan rekening</th><th scope="col">Cabang</th><th scope="col">Faktur</th><th scope="col" className="whitespace-nowrap">Jatuh tempo</th><th scope="col" data-number>Jumlah</th></tr></thead>
              <tbody>
                {groups.flatMap((g) => {
                  const a = activeAccount(d.due!.accounts, g.supplier_id);
                  return [...g.lines.map((i, n) => (
                    <tr key={i.id}><td>{n === 0 && <><strong>{g.supplier}</strong><br />{a ? `${a.bank} ${a.number}, ${a.holder}` : "Rekening belum dicatat"}</>}</td><td>{g.branch}</td><td className="whitespace-nowrap">{invoiceNo(i.number)}</td><td><span className="whitespace-nowrap">{date(i.due_date)}</span>{i.overdue ? " (lewat)" : ""}</td><td data-number>{rp(i.outstanding)}</td></tr>
                  )), <tr key={`${g.supplier_id}${g.branch_id}`}><td colSpan={4}>{`Jumlah ${g.supplier}`}</td><td data-number><strong>{rp(g.total)}</strong></td></tr>];
                })}
                <tr><td colSpan={4}><strong>Total</strong></td><td data-number><strong>{rp(groups.reduce((n, g) => n + g.total, 0))}</strong></td></tr>
              </tbody>
            </table>
          </PrintDocument>
        </PrintPreview>
      )}
    </>
  );
}

export default function CetakBayarPage(props: Props) {
  return <Main><Suspense fallback={<LoadingList rows={5} />}><Body {...props} /></Suspense></Main>;
}
