// Stok ▸ Hitung (UX-11, 17:294–296, 19 §2.9 Hitung Stok): counts at a branch (open ones and the last 60 days);
// "Hitung Stok" (pharmacist, manager) starts one, blind by default.
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { loadCounts } from "../data";
import { approvalLink, Badged, link, muted, NotOkState, otherPages, shownBranch } from "../frame";
import { StartCountForm } from "../forms";
import { CostlyUnmarked, DueCounts } from "./due";
import { COUNT_APPROVERS, COUNT_STATE, ROLE_LABEL, when } from "../labels";

export const metadata: Metadata = { title: "Hitung Stok" };

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const d = await loadCounts(typeof q.cabang === "string" ? q.cabang : undefined);
  if (d.kind !== "ok") return <NotOkState d={d} title="Hitung Stok" page="/stok/opname" art />;
  const stocked = d.items.filter((i) => i.quantity > 0);
  const start = d.stock.can_count && stocked.length > 0;
  // What is due and what is not marked yet: beside the counts from t4, under them before it, and also while there is no count.
  // Nothing due: one line under the counts, and the table has the whole page.
  const late = d.stock.can_count && d.due.some((x) => x.days_late >= 0);
  const due = (late || (d.costly && d.costly.items.length > 0)) && (
    <>
      {late && <DueCounts due={d.due} ctx={d.ctx} />}
      {d.costly && <CostlyUnmarked from={d.costly.from_rupiah} items={d.costly.items} />}
    </>
  );
  return (
    <>
    <ListPage noun="hitungan" as="section" title="Hitung Stok" subtitle="Cocokkan jumlah barang di rak dengan catatan." {...otherPages(d.stock.role, "opname", shownBranch(d))}
      actionSlot={start && <StartCountForm ctx={d.ctx} items={stocked.map((i) => ({ id: i.id, name: i.name, barcode: d.codes[i.id] }))} depots={d.depots} />}
      branch={<BranchSelect all={d.ctx.b === ""} ctx={d.ctx} branches={d.stock.branches} active={d.all ? "" : d.branch.id} path="/stok/opname" />}
      toolbar={d.stock.can_count && !start && <p className={muted}>Belum ada item yang punya stok di cabang ini, jadi belum ada yang bisa dihitung.</p>}
      side={due ? { from: "t4", below: true, content: due } : undefined}
      state={d.counts.length === 0 ? { kind: "empty", art: <RakKosongScene />, message: start ? "Belum ada hitungan. Tekan Hitung Stok untuk memulai." : d.all ? "Belum ada hitungan stok." : "Belum ada hitungan di cabang ini." } : { kind: "rows" }}>
      <DataTable caption="Hitungan" from="40em" rows={d.counts} rowKey={(c) => c.id} columns={[
        { id: "mulai", label: "Mulai dihitung", cell: (c) => <ItemCell href={`/stok/opname/${c.id}`} name={`Hitung ${when(c.started_at)}`} code={<>{c.blind && "Tanpa melihat angka sistem"}<UntilTier at="t3">{`${c.counted} dari ${c.lines} baris terhitung`}</UntilTier></>} /> },
        ...(d.all ? [{ id: "cabang", label: "Cabang", cell: (c: (typeof d.counts)[number]) => c.branch.name }] : []),
        { id: "status", label: "Status", cell: (c) => {
          // Audit V-R5 P2: from the row, the approver to the decision and the proposer to the request.
          const to = c.state === "pending_approval" ? approvalLink({ id: c.approval_id, own: d.own, decides: COUNT_APPROVERS.has(d.stock.role) && !c.hidden }) : null;
          return <Badged badge={<StatusBadge tone={COUNT_STATE[c.state].tone}>{COUNT_STATE[c.state].label}</StatusBadge>}>{to && <Link href={to.href} className={link}>{to.label}</Link>}</Badged>;
        } },
        { id: "terhitung", label: "Baris terhitung", numeric: true, at: "t3", cell: (c) => `${c.counted} dari ${c.lines}` },
        { id: "selisih", label: "Selisih", cell: (c) => (c.state === "cancelled" ? "Tidak dinilai" : c.hidden && c.state !== "draft" ? "Disembunyikan" : c.exceeds === null ? "Belum dinilai" : c.exceeds ? <span className="font-medium text-warning">Di atas ambang</span> : "Dalam ambang"), off: (c) => c.exceeds === null },
        { id: "oleh", label: "Dihitung oleh", cell: (c) => (c.started_by_name ? <PersonCell name={c.started_by_name} role={ROLE_LABEL[c.started_as]} detail={ROLE_LABEL[c.started_as]} /> : "Tidak diketahui"), off: (c) => !c.started_by_name },
      ]} />
      <p className={muted}>{`${d.stock.can_count && !late ? "Semua item sudah dihitung sesuai jadwal. " : ""}Hitungan yang sudah selesai tampil selama 60 hari.`}</p>
    </ListPage>
    {d.counts.length === 0 && due}
    </>
  );
}

export default function OpnamePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
