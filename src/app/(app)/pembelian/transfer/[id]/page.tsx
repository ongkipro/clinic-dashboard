// One transfer between branches (0247; LEDGER-10, STOCK-17): what was sent and what arrived good, what is missing or damaged and who decides it,
// the damaged goods at the receiver, who bears a loss, and the written request for medicine. Money for cost readers only.
import { PackageCheck, Truck } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { BlockedState, LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { TransferDecision, TransferDifference } from "../../../../../modules/inventory/transfers/transfers";
import { loadTransfer } from "../../data";
import { TransferActions } from "../../forms";
import { branchQ, factLink, Main, muted, NotOkState, Saved } from "../../frame";
import { canSee, date, DIFFERENCE_KIND, qty, rp, SHORTAGE, transferBadge } from "../../labels";
import { DecideForm, DisposeDamagedForm, MoveLossForm, ReleaseDamagedForm, RequestForm, WithdrawLoss } from "../case-forms";

export const metadata: Metadata = { title: "Rincian Transfer · Pembelian" };
type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const body = "m-0 text-sm text-foreground [overflow-wrap:anywhere]";

async function Body({ params, searchParams }: Props) {
  const { id } = await params;
  const { ok } = await searchParams;
  const d = await loadTransfer(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Rincian Transfer" page="/pembelian/transfer" who="transfer" missing="Transfer tidak ditemukan di cabang ini." />;
  if (!canSee(d.p.role, "transfer")) return <NotOkState d={{ kind: "forbidden", role: d.p.role }} title="Rincian Transfer" page="/pembelian/transfer" who="transfer" />;
  const t = d.transfer;
  type Line = (typeof t.lines)[number];
  const files = (subject: string) => t.papers.filter((p) => p.subject_id === subject).map((p) => <a key={p.id} href={`/pembelian/transfer/berkas/${p.id}`} className={`${factLink} justify-self-start text-sm`}>{`Unduh ${p.file_name}`}</a>);
  const of = (l: Line, kind: TransferDifference["kind"]) => t.differences.find((x) => x.line_id === l.id && x.kind === kind)?.quantity ?? 0;
  const amount = (l: Line, n: number) => `${qty(n)} ${l.unit}`;
  const arrived = t.state === "received";
  const parcel = t.papers.filter((p) => p.purpose === "parcel");
  const open = t.differences.some((x) => x.open > 0);
  const late = open && t.receipt?.due_on != null && t.receipt.due_on < t.today;
  const outcome = (x: TransferDifference, l: Line, r: TransferDecision) => [
    r.found_from > 0 && `${amount(l, r.found_from)} ditemukan di ${t.from_branch}`,
    r.found_to > 0 && (r.kind === "release" ? `${amount(l, r.found_to)} ternyata baik dan masuk stok ${t.to_branch}` : `${amount(l, r.found_to)} ditemukan di ${t.to_branch}`),
    r.lost > 0 && `${amount(l, r.lost)} ${x.kind === "damaged" ? "rusak" : "hilang"}${r.lost_value ? `, nilainya ${rp(r.lost_value)}` : ""}`,
  ].filter(Boolean).join("; ");
  const facts: [string, React.ReactNode][] = [
    ["Dari", t.from_depot ? `${t.from_branch}, ${t.from_depot}` : t.from_branch], ["Ke", t.to_depot ? `${t.to_branch}, ${t.to_depot}` : t.to_branch],
    ["Dikirim", `${date(t.created_at)}${t.created_by_name ? ` oleh ${t.created_by_name}` : ""}`],
    [t.state === "cancelled" ? "Dibatalkan" : "Diterima", t.closed_at && `${date(t.closed_at)}${t.closed_by_name ? ` oleh ${t.closed_by_name}` : ""}`],
    ["Suhu saat datang", t.receipt?.temperature != null && `${qty(t.receipt.temperature)} °C`],
    ["Selisih diputuskan paling lambat", open && t.receipt?.due_on && date(t.receipt.due_on)],
  ];
  return (
    <DetailPage as="section" title={`Transfer ke ${t.to_branch}`} subtitle={`Dari ${t.from_branch}`} avatar={<Truck />} status={transferBadge(t)}
      back={{ label: "Transfer Antar Cabang", href: `/pembelian/transfer${d.p.active_branch_id ? branchQ(d.p.role, d.p.active_branch_id) : ""}` }}
      primaryAction={t.can_receive ? { label: "Terima Transfer", href: `/pembelian/transfer/${t.id}/terima`, icon: <PackageCheck aria-hidden="true" /> } : undefined} facts={facts.filter(([, v]) => v)}
      sections={[
        { id: "transfer-barang", label: "Barang", content: (
          <DataTable caption="Barang dalam transfer" rows={t.lines} rowKey={(l) => l.id} columns={[
            { id: "barang", label: "Barang", cell: (l) => <ItemCell name={l.name} code={`Batch ${l.batch_no}`} badge={t.medicine.includes(l.id) ? <StatusBadge tone="neutral">Obat</StatusBadge> : undefined} /> },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (l) => date(l.expiry) },
            { id: "dikirim", label: "Dikirim", numeric: true, cell: (l) => amount(l, l.quantity) },
            ...(arrived ? [
              { id: "baik", label: "Datang baik", numeric: true, cell: (l: Line) => amount(l, l.quantity - of(l, "damaged") - of(l, "missing")) },
              { id: "rusak", label: "Rusak", numeric: true, cell: (l: Line) => amount(l, of(l, "damaged")), off: (l: Line) => of(l, "damaged") === 0 },
              { id: "kurang", label: "Tidak datang", numeric: true, cell: (l: Line) => amount(l, of(l, "missing")), off: (l: Line) => of(l, "missing") === 0 },
            ] : []),
          ]} />
        ) },
        ...(t.differences.length > 0 ? [{ id: "transfer-selisih", label: "Selisih", content: (
          <div className="grid min-w-0 gap-4">
            {t.receipt?.reason && <p className={body}>{`Catatan penerima: ${t.receipt.reason}`}</p>}
            {parcel.length > 0 && <div className="flex min-w-0 flex-wrap gap-x-4">{parcel.flatMap((p) => files(p.subject_id))}</div>}
            {t.can_decide === false && open && t.involved && (d.p.role === "manager" || d.p.role === "owner") && <BlockedState reason="Anda yang mengirim atau menerima transfer ini" unblock={d.p.role === "owner" ? (t.decided_by === "owner" ? "Owner lain yang memutuskan selisihnya" : "Manajer cabang pengirim mencatat keputusannya, lalu Anda menyetujuinya di Persetujuan") : "Manajer lain di cabang pengirim atau Owner yang memutuskan selisihnya"} />}
            <ul aria-label="Selisih transfer" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
              {t.differences.map((x) => {
                const l = t.lines.find((y) => y.id === x.line_id) as Line;
                return (
                  <li key={x.id} className="grid min-w-0 gap-3 py-5 first:pt-0 last:pb-0">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{`${l.name}, ${amount(l, x.quantity)}`}</h3>
                      <StatusBadge tone={x.kind === "damaged" ? "danger" : "warning"}>{DIFFERENCE_KIND[x.kind]}</StatusBadge>
                      {x.special && <StatusBadge tone="danger">Obat khusus</StatusBadge>}
                    </div>
                    <p className={muted}>{[`Batch ${l.batch_no}`, x.value !== null && `nilai ${rp(x.value)}${x.uncosted ? ", sebagian harga modal belum ada" : ""}`].filter(Boolean).join(" · ")}</p>
                    {x.decisions.map((r) => (
                      <div key={r.id} className="grid min-w-0 gap-1 border-l-2 border-border pl-3">
                        <p className={body}>{outcome(x, l, r)}{" "}
                          {r.state === "pending_approval" && <StatusBadge tone="warning">{r.level === "owner" ? "Menunggu Owner" : "Menunggu persetujuan"}</StatusBadge>}
                          {r.state === "rejected" && <StatusBadge tone="danger">Ditolak</StatusBadge>}
                          {r.state === "cancelled" && <StatusBadge tone="locked">Dibatalkan</StatusBadge>}</p>
                        <p className={muted}>{`${date(r.at)}${r.by ? ` oleh ${r.by}` : ""}: ${r.reason}`}</p>
                        {r.state === "rejected" && r.answer && <p className={muted}>{`Alasan penolakan: ${r.answer}`}</p>}
                        {r.bearer && <p className={muted}>{`Beban ${r.bearer === "from" ? t.from_branch : t.to_branch}${r.moved ? `, dipindahkan ${date(r.moved.at)}: ${r.moved.reason}` : ""}`}</p>}
                        {files(r.id)}
                        {r.approval_id && d.mine.includes(r.approval_id) && <WithdrawLoss ctx={d.ctx} transfer={t.id} approval={r.approval_id} what={outcome(x, l, r)} />}
                        {r.disposal && <p className={muted}>{[`Dimusnahkan ${date(r.disposal.at)}${r.disposal.by ? ` oleh ${r.disposal.by}` : ""}${r.disposal.witness ? `, saksi ${r.disposal.witness}` : ""}`,
                          r.disposal.handler && `diserahkan ke ${r.disposal.handler}, nomor ${r.disposal.handover_no}`, r.disposal.packaging_destroyed ? "kemasan ikut dirusak" : "kemasan belum dirusak"].filter(Boolean).join(" · ")}</p>}
                        {x.kind === "damaged" && r.state === "posted" && r.lost > 0 && !r.disposal && (t.can_handle ? <DisposeDamagedForm ctx={d.ctx} decision={r.id} amount={amount(l, r.lost)} witnesses={t.witnesses} />
                          : <p className={muted}>{`Menunggu dimusnahkan Apoteker ${t.to_branch}.`}</p>)}
                        {t.can_move && r.bearer && r.lost > 0 && <MoveLossForm key={r.bearer} ctx={d.ctx} decision={r.id} bearer={r.bearer === "from" ? "to" : "from"} to={r.bearer === "from" ? t.to_branch : t.from_branch} />}
                      </div>
                    ))}
                    {x.open > 0 && !x.waiting && (t.can_decide ? <DecideForm ctx={d.ctx} difference={x.id} kind={x.kind} open={x.open} unit={l.unit} from={t.from_branch} to={t.to_branch} alone={t.alone} />
                      : <p className={muted}>{`${amount(l, x.open)} belum diputuskan. Yang memutuskan Manajer ${t.from_branch} atau Owner.`}</p>)}
                    {x.kind === "damaged" && x.open > 0 && t.can_handle && <ReleaseDamagedForm ctx={d.ctx} difference={x.id} open={x.open} unit={l.unit} />}
                  </li>
                );
              })}
            </ul>
          </div>
        ) }] : []),
        ...(t.medicine.length > 0 ? [{ id: "transfer-permintaan", label: "Permintaan tertulis", content: (
          <div className="grid min-w-0 gap-3">
            {t.request ? <>
              <p className={body}>{`Nomor ${t.request.request_no}, ${date(t.request.requested_on)}, ditandatangani ${t.request.pharmacist_name}`}</p>
              <p className={muted}>{`${SHORTAGE[t.request.shortage]}. Dicatat ${date(t.request.recorded_at)}${t.request.recorded_by ? ` oleh ${t.request.recorded_by}` : ""}.`}</p>
              {files(t.request.id)}
            </> : t.state !== "cancelled" && <BlockedState reason="Transfer ini berisi obat, tetapi permintaan tertulisnya belum dicatat" unblock="Obat dikirim antar cabang hanya bila cabang tujuan kehabisan dan pemasok tidak dapat mengirim. Catat permintaan dari Apoteker cabang tujuan" />}
            {t.can_note && <RequestForm key={t.request?.id ?? "baru"} ctx={d.ctx} transfer={t.id} today={d.askedToday} again={t.request !== null} />}
          </div>
        ) }] : []),
      ]}>
      <div className="grid min-w-0 gap-4 empty:hidden">
        <Saved ok={ok} />
        {late && <BlockedState reason={`Selisih ini lewat batas ${date(t.receipt?.due_on as string)} dan belum diputuskan`} unblock={`Yang memutuskan Manajer ${t.from_branch} atau Owner`} />}
        {t.receipt && !t.receipt.labels_checked && <p className={muted}>Diterima sebelum pemeriksaan per batch dipakai, jadi jumlah datang dianggap sama dengan yang dikirim.</p>}
        {t.can_cancel && <TransferActions ctx={d.ctx} transfer={t.id} canCancel summary={`ke ${t.to_branch} (${t.lines.map((l) => `${l.name} batch ${l.batch_no} ${amount(l, l.quantity)}`).join(", ")})`} />}
      </div>
    </DetailPage>
  );
}

export default function RincianTransferPage(props: Props) {
  return <Main><Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense></Main>;
}
