// Akan Habis (GF-5): what runs out first at the rate of the last 90 days, the appointments that will lack material, and the limits the rate asks for.
import { ClipboardList, PackagePlus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { DataTable, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { JumpLinks, ListPage } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { direction, proposal, type RunOutItem, urgent } from "../../../../modules/inventory/run-out";
import { branchQ, muted, NotOkState, Section, wideRole } from "../frame";
import { ORDERERS, qty, when } from "../labels";
import { ASKERS } from "../permintaan/data";
import { RACIK_ROLES } from "../racik/data";
import { loadRunOut } from "./data";
import { LimitForm } from "./forms";

export const metadata: Metadata = { title: "Akan Habis" };
const TITLE = "Akan Habis";
const lasts = (i: RunOutItem) => (i.free <= 0 ? "Habis" : i.lasts === null ? "Belum terpakai" : i.lasts > 180 ? "Lebih dari 6 bulan" : `Sekitar ${i.lasts} hari`);
const supply = (i: RunOutItem) => (i.supplier ? `${i.supplier}${i.delivery_weeks ? `, kirim ${i.delivery_weeks} minggu` : ", lama kirim belum diisi"}` : "Belum ada pemasok");

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const x = await loadRunOut(typeof sp.cabang === "string" ? sp.cabang : undefined);
  if (x.kind !== "ok") return <NotOkState d={x} title={TITLE} page="/stok/akan-habis" />;
  const { items, appointments, may_set, made } = x.data;
  const rows = items.map((i) => ({ i, p: proposal(i) })), offers = rows.flatMap(({ i, p }) => (p ? [{ id: i.item_id, name: i.name, unit: i.unit, weekly: i.weekly ?? 0, min: i.min, target: i.target, minNew: p.min, targetNew: p.target, move: direction({ min: i.min, target: i.target, minNew: p.min, targetNew: p.target }), basis: made.has(i.item_id) ? "Dibuat sendiri dari formula" : supply(i) }] : []));
  const soon = items.filter(urgent), order = soon.filter((i) => !made.has(i.item_id)), make = soon.filter((i) => made.has(i.item_id)), q = branchQ(x.role, x.branch.id), wide = wideRole(x.role);
  const parts = [appointments.length > 0 && { id: "janji", label: "Janji yang kekurangan bahan" }, { id: "habis", label: "Cukup sampai kapan" }, offers.length > 0 && { id: "usulan", label: "Usulan batas" }].filter((p) => p !== false);
  return (
    <ListPage as="section" title={TITLE} subtitle="Berapa lama stok cukup, dihitung dari pemakaian 90 hari terakhir."
      branch={wide && <BranchSelect ctx={{ b: "" }} branches={x.branches} active={x.branch.id} path="/stok/akan-habis" />}
      secondary={order.length === 0 ? [] : [
        ...(ASKERS.has(x.role) ? [{ label: "Minta Barang", href: "/stok/permintaan/baru?dari=habis", icon: <PackagePlus aria-hidden="true" /> }] : []),
        ...(ORDERERS.has(x.role) ? [{ label: "Buat PO dari Batas Minimum", href: `/pembelian/po/baru?dari=menipis${wide ? `&cabang=${x.branch.id}` : ""}`, icon: <ClipboardList aria-hidden="true" /> }] : []),
      ]}
      state={items.length === 0 ? { kind: "empty", message: "Belum ada pemakaian barang di cabang ini dalam 90 hari." } : { kind: "rows" }}>
      {parts.length > 1 && <JumpLinks items={parts} />}
      {appointments.length > 0 && (
        <Section id="janji" title={`Janji yang kekurangan bahan (${appointments.length})`} description="Dihitung dari resep bahan setiap janji dalam 14 hari ke depan, dari yang paling dekat.">
          <ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm @t4/page:grid-cols-2">
            {appointments.slice(0, 20).map((a, n) => <li key={n} className="min-w-0 [overflow-wrap:anywhere]"><strong className="font-medium">{when(a.starts_at)}</strong>, {a.service}<span className="block text-muted-foreground">{`Kurang ${a.lacks.map((l) => `${l.name} ${qty(l.quantity, l.unit)}`).join(", ")}`}</span></li>)}
          </ul>
          {appointments.length > 20 && <p className={muted}>{`Dan ${appointments.length - 20} janji lain.`}</p>}
        </Section>
      )}
      <Section id="habis" title="Cukup sampai kapan" description={soon.length > 0 ? `${soon.length} barang perlu disiapkan sekarang.` : "Tidak ada barang yang habis sebelum kiriman berikutnya."}>
        {make.length > 0 && RACIK_ROLES.includes(x.role as never) && <p className="m-0 text-sm">{`Dibuat sendiri: `}{make.map((i, n) => <span key={i.item_id}>{n > 0 && ", "}<Link className="font-medium text-primary underline underline-offset-2" href={`/stok/racik/formula/${made.get(i.item_id)}${x.role === "pharmacist" ? "/buat" : ""}`}>{i.name}</Link></span>)}{x.role === "pharmacist" ? ". Buka untuk membuatnya lagi." : ". Apoteker yang membuatnya lagi."}</p>}
        <DataTable caption="Lama stok cukup per barang" rows={items} rowKey={(i) => i.item_id} columns={[
          { id: "barang", label: "Barang", cell: (i) => <><ItemCell name={i.name} href={`/stok/item/${i.item_id}${q}`} code={made.has(i.item_id) ? "Dibuat sendiri dari formula" : supply(i)} badge={urgent(i) ? <StatusBadge tone={i.free <= 0 ? "danger" : "warning"}>{i.free <= 0 ? "Habis" : "Siapkan"}</StatusBadge> : undefined} />
            {i.need !== null && <UntilTier at="t4">{`Untuk janji 14 hari ${qty(i.need, i.unit)}`}</UntilTier>}</> },
          { id: "tersedia", label: "Tersedia", numeric: true, cell: (i) => qty(i.free, i.unit) },
          { id: "pakai", label: "Dipakai per minggu", numeric: true, off: (i) => i.weekly === null, cell: (i) => (i.weekly === null ? "Belum terpakai" : qty(Math.round(i.weekly * 10) / 10, i.unit)) },
          { id: "cukup", label: "Cukup", numeric: true, cell: (i) => <span className="whitespace-nowrap">{lasts(i)}</span> },
          { id: "janji", label: "Untuk janji 14 hari", numeric: true, at: "t4", off: (i) => i.need === null, cell: (i) => (i.need === null ? "Tidak ada" : qty(i.need, i.unit)) },
        ]} />
        <p className={muted}>Pemakaian: diserahkan ke pasien, dipakai di tindakan, dan dipakai klinik. Barang yang dibuang atau dikirim ke cabang lain tidak dihitung.</p>
      </Section>
      <Section id="usulan" title={`Usulan batas (${offers.length})`} description="Minimum cukup sampai kiriman berikutnya ditambah satu minggu; isi sampai cukup untuk empat minggu lagi. Pemasok tanpa lama kirim dihitung satu minggu.">
        {offers.length === 0 ? <p className={muted}>{items.some((i) => i.weekly !== null && i.min_new === null) ? "Belum ada usulan. Usulan muncul setelah barang tercatat minimal empat minggu." : "Batas yang ada sudah sesuai pemakaian."}</p>
          : may_set ? <LimitForm key={x.branch.id} ctx={x.ctx} branch={wide ? x.branch.id : ""} rows={offers} />
            : <><ul className="m-0 grid min-w-0 list-none gap-2 p-0 text-sm @t4/page:grid-cols-2">{offers.map((o) => <li key={o.id} className="[overflow-wrap:anywhere]"><strong className="font-medium">{o.name}</strong><span className="block text-muted-foreground">{`Minimum ${qty(o.minNew, o.unit)}, isi sampai ${qty(o.targetNew, o.unit)}. Sekarang ${o.min === null ? "belum diatur" : `${qty(o.min)} dan ${qty(o.target, o.unit)}`}.`}</span></li>)}</ul><p className={muted}>Apoteker atau Pembelian yang mengubah batas.</p></>}
      </Section>
    </ListPage>
  );
}

export default function AkanHabisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<LoadingList rows={5} />}><Body searchParams={searchParams} /></Suspense></main>;
}
