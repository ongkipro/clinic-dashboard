// Hitung Ruang (GF-2): the nurse or therapist counts the ordinary goods of one room blind. What agrees is done at once; a difference waits for the manager. Toxins and
// goods of high value are counted by the pharmacist in Stok Opname, as before.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../../components/ui/announcer";
import { LoadingList } from "../../../../../components/ui/states";
import { NoBranch } from "../../no-branch";
import { day } from "../../sisa/labels";
import { loadRoomStock } from "../data";
import { CountForm } from "../forms";

export const metadata: Metadata = { title: "Hitung Ruang" };
const TITLE = "Hitung Ruang";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [d, sp] = await Promise.all([loadRoomStock(), searchParams]);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || (d.kind === "ok" && d.role !== "nurse" && d.role !== "therapist")) return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "hitungan ruang", roles: ["nurse", "therapist"], role: d.role }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  const room = d.stock.rooms.find((r) => r.id === sp.ruang) ?? d.stock.rooms[0];
  const back = { label: "Stok Ruang", href: room ? `/ruang/stok?ruang=${room.id}` : "/ruang/stok" };
  const lines = (room?.items ?? []).filter((i) => i.ordinary).flatMap((i) => i.batches.map((b) => ({ batch: b.batch_id, name: i.name, unit: i.unit, no: b.batch_no, expiry: day(b.expiry), recalled: b.unfit === "recalled" }))).filter((l) => !l.recalled);
  const skipped = (room?.items ?? []).filter((i) => !i.ordinary && i.quantity > 0).map((i) => i.name);
  return (
    <Announcer>
      <PageTitle title={TITLE} back={back} subtitle={`${room ? `${room.name}. ` : ""}Hitung yang benar-benar ada, termasuk isi kemasan yang terbuka. Jumlah di sistem sengaja tidak ditampilkan.`} />
      <Announcement quiet />
      {!room || lines.length === 0 ? <ListPage as="section" title="Barang" state={{ kind: "empty", message: "Tidak ada barang yang bisa dihitung di ruang ini.", action: "Kembali ke Stok Ruang", actionHref: back.href }} />
        : room.count_waits ? <ListPage as="section" title="Barang" state={{ kind: "empty", message: "Hitungan ruang ini masih menunggu keputusan manajer.", action: "Kembali ke Stok Ruang", actionHref: back.href }} />
          : <CountForm ctx={d.ctx} depot={room.id} back={back.href} others={skipped} lines={lines} />}
      {skipped.length > 0 && (lines.length === 0 || room?.count_waits) && <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{`Dihitung apoteker: ${skipped.join(", ")}.`}</p>}
    </Announcer>
  );
}

export default function HitungRuangPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={5} /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
