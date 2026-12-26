// Berita Acara Pemusnahan (STOCK-18; 0217): one disposal with its item, batch, cause, value, witness, approver and the papers of the waste
// handler, printable for signature. The pharmacist fills in the papers here.
import type { Metadata } from "next";
import { Suspense } from "react";
import { PrintButton } from "../../../../../../components/print/print-button";
import { PrintDocument } from "../../../../../../components/print/print-document";
import { PrintPreview, SAVE_PDF } from "../../../../../../components/print/print-preview";
import { FormSection } from "../../../../../../components/templates/form-page";
import { PageTitle } from "../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../components/ui/states";
import { loadDisposalReport } from "../../../data";
import { NotOkState } from "../../../frame";
import { date, qty, UNFIT_LABEL, when } from "../../../labels";
import { jakartaToday } from "../../../../keuangan/period";
import { NoticeForm, PapersForm } from "../../forms";
import { DISPOSAL_STATE } from "../../model";

const TITLE = "Berita Acara Pemusnahan";
export const metadata: Metadata = { title: "Berita Acara Pemusnahan · Stok" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadDisposalReport(id);
  if (d.kind !== "ok") return <NotOkState d={d} title={TITLE} page="/stok/pemusnahan" open />;
  const r = d.report;
  const st = DISPOSAL_STATE[r.state];
  const done = r.state === "posted";
  const p = r.papers;
  const rows: [string, string][] = [
    ["Item", `${r.name}${r.registration_no ? `, izin edar ${r.registration_no}` : ""}`],
    ["Batch", `${r.batch_no}, kedaluwarsa ${date(r.expiry)}${r.vial ? ", sisa vial terbuka" : ""}`],
    ["Jumlah", `${qty(r.quantity, r.unit)}, nilai sekitar Rp${new Intl.NumberFormat("id-ID").format(r.value)}`],
    ["Sebab", UNFIT_LABEL[r.cause] ?? "Lainnya"],
    ["Diajukan", `${when(r.requested_at)}${r.requested_by ? ` oleh ${r.requested_by}` : ""}`],
    ["Persetujuan", r.approved_by ? `${r.approved_by}, ${when(r.approved_at!)}` : r.level === "none" ? "Tidak perlu, sesuai batas nilai" : "Belum ada"],
    ["Dilaksanakan", done && r.closed_at ? when(r.closed_at) : "Belum dilaksanakan"],
    ["Label dan kemasan", p?.packaging_destroyed ? "Sudah dirusak" : "Belum tercatat"],
    ["Dilaporkan ke", r.notice ? `${r.notice.reported_to}, ${date(r.notice.reported_on)}${r.notice.report_no ? `, nomor ${r.notice.report_no}` : ""}` : "Belum tercatat"],
    ["Pengolah limbah", p?.handler_name ? `${p.handler_name}, nomor serah terima ${p.handover_no}` : "Belum tercatat"],
  ];
  return (
    <>
      <PageTitle title={TITLE} subtitle={`${r.name}, batch ${r.batch_no}`} back={{ label: "Pemusnahan", href: "/stok/pemusnahan" }} status={st ? { tone: st.tone, label: st.label } : undefined} actionSlot={<PrintButton />} />
      <PrintPreview title="Berita acara ini" items={[r.approved_by ? "Dicetak untuk ditandatangani Apoteker, saksi, dan yang menyetujui." : "Dicetak untuk ditandatangani Apoteker dan saksi.", ...(done && !r.can_write && (!p || !r.notice) ? ["Apoteker cabang melengkapi yang belum tercatat di halaman ini."] : []), SAVE_PDF]}
        side={done && r.can_write && (
          <FormSection title="Lengkapi catatannya" stacked description="Setelah limbah diserahkan ke pengolah, dan setelah laporannya dikirim.">
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              <PapersForm ctx={d.ctx} disposal={r.id} packaging={p?.packaging_destroyed ?? false} handler={p?.handler_name ?? null} handoverNo={p?.handover_no ?? null} />
              <NoticeForm ctx={d.ctx} disposal={r.id} value={r.notice} from={jakartaToday(new Date(r.closed_at ?? r.requested_at))} today={jakartaToday()} />
            </div>
          </FormSection>
        )}>
      <PrintDocument clinic={r.clinic} branch={r.branch} title={TITLE} reason={r.reason} printedBy={d.by} printedAt={when(new Date().toISOString())}
        signatures={[{ role: "Apoteker", name: r.requested_by ?? undefined }, { role: "Saksi", name: r.witness ?? undefined }, ...(r.approved_by ? [{ role: "Yang menyetujui", name: r.approved_by }] : [])]}>
        <table><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>
      </PrintDocument>
      </PrintPreview>
    </>
  );
}

export default function BeritaAcaraPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Pemusnahan", href: "/stok/pemusnahan" }} /><LoadingList rows={4} /></>}><Body params={params} /></Suspense>
    </main>
  );
}
