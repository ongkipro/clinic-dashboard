// Catat Berhalangan (FF-2, 0495): a person, a room or a device cannot be used from now or later. One form page, reached from Janji Terdampak, Papan,
// Bertugas Hari Ini and Hari Ini; saving closes the hours at once and opens the worklist of the appointments it touches. `ubah`: the end of a record.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../../components/shell/branch-select";
import { ListPage, PageTitle } from "../../../../../components/templates/templates";
import { LoadingList } from "../../../../../components/ui/states";
import { affectedHref, causeValue } from "../../janji-text";
import { localDate, time } from "../../labels";
import { loadCatat } from "../data";
import { KEEPERS, outageTime } from "../model";
import { ChangeForm, RecordForm } from "./form";
import { AskBranch } from "../../../pembelian/frame";

export const metadata: Metadata = { title: "Catat Berhalangan" };
type Q = { cabang?: string; sebab?: string; ubah?: string };
const TITLE = "Catat Berhalangan";

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await loadCatat(q);
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "blocked", reason: "Belum ada cabang aktif", unblock: "Pilih cabang di Saya › Ganti Cabang" }} />;
  if (p.kind === "choose") return <ListPage as="section" title={TITLE} state={{ kind: "rows" }}><AskBranch branches={p.branches} path="/jadwal/terdampak/catat" keep={q} ask="Berhalangan di cabang mana?" /></ListPage>;
  if (p.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "pencatatan berhalangan", page: "/jadwal/terdampak", role: p.kind === "forbidden" ? p.role : undefined }} />;
  const tz = p.branch.timezone;
  const back = affectedHref(p.branch.id, p.edit ? { kind: p.edit.kind, id: p.edit.resourceId } : p.cause);
  if (q.ubah) {
    if (!p.edit) return <><PageTitle title="Ubah Waktu Berhalangan" back={{ href: back, label: "Janji Terdampak" }} /><p role="status" className="m-0 text-sm font-medium">Catatan ini sudah selesai atau sudah dicabut.</p></>;
    const o = p.edit;
    return (
      <>
        <PageTitle title="Ubah Waktu Berhalangan" subtitle={`${o.name} · ${outageTime(o, p.today, tz, p.now)}`} back={{ href: back, label: "Janji Terdampak" }} />
        <ChangeForm ctx={p.ctx} branch={p.branch.id} id={o.id} sebab={causeValue({ kind: o.kind, id: o.resourceId })} staff={o.kind === "staff"} day={localDate(o.from, tz)} today={p.today}
          until={o.until && { date: localDate(new Date(o.until.getTime() - 1), tz), time: time(o.until, tz).replace(".", ":") }} back={back} />
      </>
    );
  }
  const group = (word: "tenaga" | "ruang" | "alat", label: string, rows: { id: string; name: string; active?: boolean; left?: boolean }[]) =>
    rows.filter((x) => x.active !== false && !x.left).map((x) => ({ value: `${word}:${x.id}`, label: x.name, group: label }));
  return (
    <>
      <PageTitle title={TITLE} subtitle="Petugas, ruang, atau alat yang tidak bisa dipakai. Jamnya langsung tertutup, janji pasien tetap ada sampai Anda urus." back={{ href: back, label: "Janji Terdampak" }} />
      <div className="min-w-0 empty:hidden"><BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path="/jadwal/terdampak/catat" /></div>
      <RecordForm key={p.branch.id} ctx={p.ctx} branch={p.branch.id} today={p.today} sebab={p.cause ? causeValue(p.cause) : ""} keeper={KEEPERS.includes(p.role)} back={back}
        options={[...group("tenaga", "Petugas", p.options.performers), ...group("ruang", "Ruang", p.options.rooms), ...group("alat", "Alat", p.options.devices)]} />
    </>
  );
}

export default function CatatBerhalanganPage({ searchParams }: { searchParams: Promise<Q> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<><PageTitle title={TITLE} back={{ label: "Janji Terdampak", href: "/jadwal/terdampak" }} /><LoadingList rows={4} label="Memuat formulir" /></>}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
