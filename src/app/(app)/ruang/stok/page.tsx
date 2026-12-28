// Stok Ruang (GF-2): what lies in the treatment rooms of the active branch, for who works there. One room at a time: what is left, what is open and until when, what
// expires soon and what is missing up to the level of the room. No prices. Nurse, therapist and doctor ask for a refill; pharmacist and manager set the level.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RakKosongScene } from "../../../../components/art/scenes";
import { UntilTier } from "../../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { ItemCell } from "../../../../components/templates/person";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { buttonVariants } from "../../../../components/ui/button";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { WorklistRefresh } from "../../../../components/ui/worklist-refresh";
import { refillProposal, type RoomItem } from "../../../../modules/inventory/rooms";
import { activeZone } from "../../active-zone";
import { momentAt } from "../../branch-time";
import { Section } from "../../pemeriksaan/section";
import { NoBranch } from "../no-branch";
import { amount, day } from "../sisa/labels";
import { loadRoomStock } from "./data";
import { LevelForm, OpenPackForm, RefillForm, WithdrawRefill } from "./forms";

export const metadata: Metadata = { title: "Stok Ruang" };
const TITLE = "Stok Ruang";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [d, sp, tz] = await Promise.all([loadRoomStock(), searchParams, activeZone()]);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "stok ruang", page: "/ruang/stok", role: d.role, roles: ["nurse", "therapist", "doctor", "pharmacist", "manager"] }} />;
  if (d.kind === "no-branch") return <NoBranch title={TITLE} />;
  const { rooms, goods } = d.stock;
  const works = d.role === "nurse" || d.role === "therapist" || d.role === "doctor";
  const counts = d.role === "nurse" || d.role === "therapist";
  if (rooms.length === 0) return (
    <ListPage as="section" title={TITLE} state={{ kind: "empty", art: <RakKosongScene />, message: d.role === "pharmacist" || d.role === "manager" ? "Belum ada depot ruang di cabang ini. Tambahkan depot dengan jenis Ruang Tindakan." : "Belum ada depot ruang di cabang ini. Minta apoteker membuatnya di Gudang & Depot.",
      ...(d.role === "pharmacist" || d.role === "manager" ? { action: "Buka Gudang & Depot", actionHref: "/stok/depot" } : {}) }} />
  );
  const room = rooms.find((r) => r.id === sp.ruang) ?? rooms[0];
  const fit = (i: RoomItem) => i.batches.filter((b) => !b.unfit).reduce((n, b) => n + b.quantity, 0);
  const open = (i: RoomItem) => i.batches.filter((b) => b.opened);
  const first = (i: RoomItem) => i.batches[0];
  const marks = (i: RoomItem) => (
    <span className="flex flex-wrap gap-1">
      {i.batches.some((b) => b.unfit) && <StatusBadge tone="danger">Ada yang tidak boleh dipakai</StatusBadge>}
      {open(i).some((b) => b.opened!.lapsed) && <StatusBadge tone="danger">Lewat batas pakai</StatusBadge>}
      {i.par !== null && fit(i) < i.par && <StatusBadge tone="warning">Perlu diisi</StatusBadge>}
      {i.batches.some((b) => b.near && !b.unfit) && <StatusBadge tone="warning">Segera kedaluwarsa</StatusBadge>}
    </span>
  );
  const marked = (i: RoomItem) => i.batches.some((b) => b.unfit || b.near || b.opened?.lapsed) || (i.par !== null && fit(i) < i.par);
  const opened = (i: RoomItem) => open(i).map((b) => `Sisa ${amount(b.opened!.remaining, i.unit)}, dibuka ${momentAt(b.opened!.at, tz)}, pakai sebelum ${momentAt(b.opened!.use_by, tz)}`).join("; ") || "Tidak ada yang terbuka";
  const expiry = (i: RoomItem) => (first(i) ? day(first(i).expiry) : "Tidak ada stok");
  const sealed = (i: RoomItem) => i.batches.find((b) => !b.unfit && !b.opened && b.quantity > 0);
  const step = (i: RoomItem) => (works && i.openable && open(i).length === 0 && sealed(i)
    ? <OpenPackForm ctx={d.ctx} depot={room.id} name={i.name} batch={{ id: sealed(i)!.batch_id, no: sealed(i)!.batch_no }} />
    : !works ? <LevelForm ctx={d.ctx} depot={room.id} item={i.item_id} name={i.name} par={i.par} /> : null);
  const steps = room.items.some((i) => Boolean(step(i)));
  const r = room.refill, last = room.last_refill;
  return (
    <Announcer>
      <ListPage as="section" title={TITLE} subtitle="Yang ada di ruang tindakan, yang sudah dibuka, dan yang perlu diisi." toolbar={<Announcement />} noun="barang"
        sort={rooms.length > 1 ? rooms.map((x) => ({ label: x.name, href: `/ruang/stok?ruang=${x.id}`, active: x === room })) : undefined} sortLabel="Ruang"
        state={room.items.length === 0 ? { kind: "empty", message: works ? `Belum ada barang di ${room.name}. Minta isi ruang untuk mengisinya.` : `Belum ada barang di ${room.name}.` } : { kind: "rows" }}
        actionSlot={<div className="flex min-w-0 flex-wrap items-start gap-2">
          {counts && !room.count_waits && room.items.some((i) => i.ordinary && i.quantity > 0) && <Link href={`/ruang/stok/hitung?ruang=${room.id}`} className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>Hitung Ruang</Link>}
          {works && !r && <RefillForm key={room.id} ctx={d.ctx} depot={room.id} room={room.name} goods={goods} proposal={refillProposal(room)} />}
          {!works && <LevelForm key={room.id} ctx={d.ctx} depot={room.id} goods={goods} />}
        </div>}
        figures={r && (
          <Section id="permintaan" title="Menunggu apoteker" description={`Diminta ${r.by ?? "staf ruang"}, ${momentAt(r.requested_at, tz)}`}>
            <p className="m-0 text-sm [overflow-wrap:anywhere]">{r.lines.map((l) => `${l.name} · ${amount(l.quantity, l.unit)}`).join(", ")}</p>
            {r.note && <p className={muted}>{r.note}</p>}
            {works && <WithdrawRefill ctx={d.ctx} refill={r.id} />}
          </Section>
        )}>
        {room.count_waits && <p role="status" className={muted}>Hitungan ruang ini menunggu keputusan manajer.</p>}
        {!r && last && Date.parse(last.closed_at!) > Date.parse(d.stock.today) - 2 * 86_400_000 && (
          <p role="status" className={muted}>{last.state === "refused" ? `Permintaan terakhir ditolak: ${last.reason}` : `Terakhir diisi ${momentAt(last.closed_at!, tz)}: ${last.lines.map((l) => `${l.name} · ${amount(l.issued ?? 0, l.unit)}${(l.issued ?? 0) < l.quantity ? ` dari ${amount(l.quantity, l.unit)}` : ""}`).join(", ")}`}</p>
        )}
        <TableOrRows label={`Barang di ${room.name}`} rows={room.items} rowKey={(i) => i.item_id}
            columns={[
              { id: "barang", label: "Barang", fill: true, cell: (i) => <ItemCell name={i.name} code={<>{first(i) && `Batch ${i.batches.map((b) => b.batch_no).join(", ")}`}<UntilTier at="t4">{`Batas isi ${i.par === null ? "belum diatur" : amount(i.par, i.unit)}`}</UntilTier></>} /> },
              { id: "status", label: "Tanda", cell: (i) => (marked(i) ? marks(i) : i.par === null ? <StatusBadge tone="neutral">Tanpa batas</StatusBadge> : <StatusBadge tone="success">Cukup</StatusBadge>) },
              { id: "sisa", label: "Di ruang", numeric: true, cell: (i) => amount(i.quantity, i.unit) },
              { id: "batas", label: "Batas isi", numeric: true, at: "t4", cell: (i) => (i.par === null ? "Belum diatur" : amount(i.par, i.unit)), off: (i) => i.par === null },
              { id: "kedaluwarsa", label: "Kedaluwarsa terdekat", cell: expiry },
              { id: "terbuka", label: "Kemasan terbuka", cell: opened, off: (i) => open(i).length === 0 },
              ...(steps ? [{ id: "aksi", label: "Aksi", numeric: true, cell: step }] : []),
            ]}
            row={(i) => (
              <WorkRow key={i.item_id} name={i.name} badge={marked(i) && marks(i)} next={step(i)}
                detail={[`${amount(i.quantity, i.unit)} di ruang`, i.par !== null && `batas ${amount(i.par, i.unit)}`, first(i) && `kedaluwarsa ${expiry(i)}`].filter(Boolean).join(" · ")}>
                {open(i).length > 0 && <p className={muted}>{opened(i)}</p>}
              </WorkRow>
            )} />
        {room.counted_at && <p className="m-0 text-xs text-muted-foreground">{`Terakhir dihitung ${momentAt(room.counted_at, tz)}.`}</p>}
      </ListPage>
    </Announcer>
  );
}

export default function StokRuangPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} /><LoadingList rows={5} /></>}><Body searchParams={searchParams} /></Suspense>
      <WorklistRefresh />
    </main>
  );
}
