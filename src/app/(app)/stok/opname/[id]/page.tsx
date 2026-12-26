// Stok ▸ Hitungan (17:294–296): per batch the counted quantity; a blind count hides the system quantity until
// decided (0217: from its counters also while it waits). Ajukan Hitungan applies within the SET-43 threshold or waits in Persetujuan (PR-44).
import { ClipboardCheck } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";
import { cn } from "cn";
import { DataTable } from "../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../components/templates/person";
import { DetailPage } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import { loadCount } from "../../data";
import { approvalLink, muted, NotOkState, Two } from "../../frame";
import { CountFind } from "../find";
import { FoundForm, NoteForm } from "../forms";
import { CancelCountForm, CountLineFields, SubmitCountForm } from "../../forms";
import { COUNT_APPROVERS, COUNT_STATE, date, qty, WAIT_LABEL, when } from "../../labels";

export const metadata: Metadata = { title: "Hitungan · Stok" };

async function Body({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = await loadCount(id);
  if (d.kind !== "ok") return <NotOkState d={d} title="Hitungan" page="/stok/opname" />;
  const c = d.count;
  const st = COUNT_STATE[c.state];
  // Audit V-R5 P2: from a waiting count, the proposer to the request and the approver to the decision.
  const asked = c.state === "pending_approval" ? approvalLink({ id: c.approval_id, own: d.own, decides: COUNT_APPROVERS.has(d.stock.role) && !c.hidden }) : null;
  const done = c.lines.filter((l) => l.counted_qty !== null).length;
  const name = (l: (typeof c.lines)[number]) => <ItemCell name={l.name} code={`Batch ${l.batch_no}${l.depot ? `, ${l.depot}` : ""}`} />;
  const place = (l: (typeof c.lines)[number]) => `${l.name} batch ${l.batch_no}${l.depot ? `, ${l.depot}` : ""}`;
  // The counter of a blind count sees neither the system quantity nor the difference until the decision (0217).
  const waits = c.state === "pending_approval" ? (c.hidden ? "Angka sistem dan selisihnya disembunyikan sampai ada keputusan."
    : c.wait_codes?.length ? `Menunggu keputusan karena ${c.wait_codes.map((w) => WAIT_LABEL[w]).filter(Boolean).join(", ")}.` : null) : null;
  const report = !c.hidden && ["pending_approval", "applied", "rejected"].includes(c.state);
  return (
    <DetailPage as="section" back={{ label: "Hitung Stok", href: "/stok/opname" }} title={`Hitung ${when(c.started_at)}`}
      subtitle={`${d.stock.branches.length > 1 ? `${d.stock.branches.find((b) => b.id === c.branch_id)?.name ?? "Cabang lain"} · ` : ""}${done} dari ${c.lines.length} baris terhitung${c.blind ? " · tanpa melihat angka sistem" : ""}`} status={{ tone: st.tone, label: st.label }}
      avatar={<ClipboardCheck />}
      related={[...(asked ? [asked] : []), ...(report ? [{ label: "Laporan Selisih", href: `/stok/opname/${c.id}/laporan` }] : [])]}
      sections={[
        { id: "baris", label: "Batch", content: c.can_count ? (
          <>
          {d.recalled.length > 0 && <p className={cn(muted, "mb-4")}>{`Batch yang ditarik tidak ikut dihitung: ${d.recalled.join(", ")}. Simpan terpisah sampai dimusnahkan.`}</p>}
          <div className="mb-4"><CountFind lines={c.lines.map((l) => ({ line: l.id, name: l.name, barcode: d.codes[l.item_id] }))} /></div>
          <ul aria-label="Batch dihitung" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {c.lines.map((l) => (
              <li key={l.id} className="grid min-w-0 items-center gap-x-6 gap-y-3 py-4 first:pt-0 last:pb-0 min-[820px]:grid-cols-2">
                <div className="grid min-w-0 content-start gap-0.5">
                  <span className="text-sm font-medium [overflow-wrap:anywhere]">{`${l.name} · Batch ${l.batch_no}${l.depot ? ` · ${l.depot}` : ""}`}</span>
                  <span className="text-sm tabular-nums text-muted-foreground">{`Kedaluwarsa ${date(l.expiry)}${l.system_qty !== null ? `, angka sistem ${qty(l.system_qty, l.unit)}` : ""}`}</span>
                  {l.counted_qty !== null && <span className="text-sm tabular-nums">{`Dihitung ${qty(l.counted_qty, l.unit)}${l.difference ? `, selisih ${l.difference > 0 ? "+" : ""}${qty(l.difference, l.unit)}.${l.note ? "" : " Tulis alasannya."}` : ""}`}</span>}
                </div>
                <CountLineFields line={l.id} counted={l.counted_qty} unit={l.unit} label={place(l)} reason={c.blind ? undefined : { value: l.note }} />
              </li>
            ))}
            <li className="py-4 last:pb-0"><FoundForm ctx={d.ctx} count={c.id} items={d.items.map((i) => ({ ...i, barcode: d.codes[i.id] }))} depots={d.depots} pharmacist={d.stock.role === "pharmacist"} /></li>
          </ul>
          </>
        ) : (
          <DataTable caption="Batch dihitung" rows={[...c.lines].sort((a, b) => Number(!a.difference) - Number(!b.difference))} rowKey={(l) => l.id} columns={[
            { id: "item", label: "Item", cell: name },
            { id: "kedaluwarsa", label: "Kedaluwarsa", cell: (l) => date(l.expiry) },
            { id: "sistem", label: "Angka sistem", numeric: true, cell: (l) => (l.system_qty === null ? "Disembunyikan" : qty(l.system_qty, l.unit)), off: (l) => l.system_qty === null },
            { id: "terhitung", label: "Terhitung", numeric: true, cell: (l) => (l.counted_qty === null ? "Belum dihitung" : qty(l.counted_qty, l.unit)), off: (l) => l.counted_qty === null },
            { id: "selisih", label: "Selisih", numeric: true, cell: (l) => (l.difference === null ? "Belum ada" : l.difference === 0 ? "Cocok"
              : <StatusBadge tone={c.state === "applied" ? "neutral" : "warning"}>{`${l.difference > 0 ? "+" : ""}${qty(l.difference, l.unit)}`}</StatusBadge>), off: (l) => l.difference === null },
            ...(c.hidden || c.state === "cancelled" ? [] : [{ id: "alasan", label: "Alasan", off: (l: (typeof c.lines)[number]) => !l.note && !(c.can_note && l.difference), cell: (l: (typeof c.lines)[number]) => (l.note ? <Two a={l.note} b={l.note_by} />
              : !l.difference ? "Tidak perlu" : c.can_note ? <NoteForm ctx={d.ctx} count={c.id} line={l.id} label={place(l)} /> : "Belum ditulis") }]),
          ]} />
        ) },
        ...(d.stock.can_count && d.stock.active_branch_id === c.branch_id && (c.can_count || asked)
          ? [{ id: "ajukan", label: "Ajukan", content: <SubmitCountForm ctx={d.ctx} count={c.id} open={c.can_count} closed={c.state === "cancelled" ? "Hitungan ini dibatalkan, jadi tidak diajukan." : "Hitungan sudah diajukan."} follow={asked} /> }] : []),
        ...(c.reason ? [{ id: "ket", label: "Keterangan", side: true, content: (
          <div className="grid min-w-0 gap-1">
            <p className="m-0 max-w-[70ch] [overflow-wrap:anywhere]">{c.reason}</p>
            {waits && <p className={muted}>{waits}</p>}
            {c.threshold_pct !== null && !c.hidden && !(c.exceeds && waits) && (
              <p className={muted}>
                {c.exceeds ? `Selisih melebihi ambang ${qty(c.threshold_pct)}%${c.state === "applied" ? ", dan sudah disetujui" : c.state === "rejected" ? ", dan tidak disetujui" : ", perlu persetujuan Owner atau Manajer"}.` : `Selisih dalam ambang ${qty(c.threshold_pct)}%.`}
              </p>
            )}
          </div>
        ) }] : []),
        ...(c.can_cancel ? [{ id: "batal", label: "Batalkan", side: true, content: <CancelCountForm ctx={d.ctx} count={c.id} /> }] : []),
      ]}
    />
  );
}

export default function CountPage(props: { params: Promise<{ id: string }> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} record />}><Body {...props} /></Suspense>
    </main>
  );
}
