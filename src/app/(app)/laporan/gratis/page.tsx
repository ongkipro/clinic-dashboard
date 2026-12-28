// Tindakan & Produk Gratis (P06, rulebook 23): each treatment or product given for nothing, what it is worth, why, for whom of the doctors, and who approved.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { type DataColumn, DataTable } from "../../../../components/templates/data-table";
import { ListPage, ReportTable } from "../../../../components/templates/templates";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { rp, when } from "../../kasir/labels";
import { Figures } from "../../keuangan/figures";
import { day } from "../../keuangan/kewajiban/labels";
import { ReportFilter } from "../_components/report-filter";
import { parseAtribusiFilters, todayJakarta } from "../atribusi/data";
import { BACK } from "../notes";
import { type FreeRow, type Group, KIND, loadFreeWorkIn } from "./data";

export const metadata: Metadata = { title: "Tindakan & Produk Gratis" };
const TITLE = "Tindakan & Produk Gratis";
const PATH = "/laporan/gratis";
const ROLES = new Set(["owner", "auditor"]);

const COLUMNS: [DataColumn<FreeRow>, ...DataColumn<FreeRow>[]] = [
  { id: "item", label: "Yang diberikan", fill: true, cell: (r) => (
    <span className="grid min-w-0 gap-0.5">
      <span className="font-medium [overflow-wrap:anywhere]">{r.item}</span>
      <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{r.reason_text ?? KIND[r.reason]}</span>
      {r.code && <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{r.code_bills ? `Kode ${r.code}: ${r.code_bills} tagihan dibayar, ${rp(r.code_paid ?? 0)}` : `Kode ${r.code}: belum dipakai`}</span>}
    </span>
  ) },
  { id: "waktu", label: "Waktu", cell: (r) => when(r.at) },
  { id: "cabang", label: "Cabang", cell: (r) => r.branch, at: "t4" },
  { id: "dokter", label: "Dokter", cell: (r) => r.doctor ?? "Tanpa dokter" },
  { id: "disetujui", label: "Disetujui", cell: (r) => r.approved_by ?? (r.reason === "perawatan" ? `Ditandai ${r.asked_by ?? "staf"}` : "Belum tercatat"), at: "t4" },
  { id: "nilai", label: "Harga normal", numeric: true, cell: (r) => (r.value == null ? "Belum ada harga" : rp(r.value)) },
  { id: "tagihan", label: "Tagihan", cell: (r) => (r.invoice_id ? <Link href={`/kasir/${r.invoice_id}`} className="font-medium text-primary underline underline-offset-2">{r.invoice_number ?? "Buka"}</Link> : "Tanpa tagihan") },
];
const groupRows = (g: Group[]) => g.map((x) => ({ nama: x.label, jumlah: String(x.count), nilai: rp(x.value) }));

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  const ctx = rc.kind === "ok" ? rc.active.context : null;
  const denied = <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "daftar tindakan dan produk gratis", page: PATH, role: ctx?.actingRole }} />;
  if (!ctx || !ROLES.has(ctx.actingRole)) return denied;
  const parsed = parseAtribusiFilters(await searchParams);
  if (!parsed.ok) {
    if (parsed.reason === "bad-branch") notFound();
    return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "filtered-empty", message: "Periode ini tidak dapat dipakai. Pilih paling lama satu tahun, sampai hari ini.", clearHref: PATH }} />;
  }
  let d;
  try {
    d = await withTenantContext(await appPool(), ctx, (db) => loadFreeWorkIn(db, parsed.filters));
  } catch (e) {
    if (e instanceof CommandError && e.code === "ERR_NOT_FOUND") notFound();
    if (e instanceof CommandError && e.code === "ERR_FORBIDDEN") return denied;
    throw e;
  }
  const top = d.byDoctor.find((g) => g.key !== "");
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle="Semua yang diberikan tanpa bayaran, alasannya, dan siapa yang menyetujui." state={{ kind: "rows" }}
      toolbar={<ReportFilter path={PATH} from={d.from} to={d.to} max={todayJakarta()} branches={d.branches} branchId={d.branchId} keep={{ dari: d.from, sampai: d.to }}
        note={<span className="hidden print:inline">{`Periode ${d.from === d.to ? day(d.from) : `${day(d.from)} – ${day(d.to)}`}`}</span>} />}>
      <Figures items={[
        { id: "jumlah", label: "Diberikan gratis", value: String(d.rows.length), note: "Tindakan dan produk pada periode ini" },
        { id: "nilai", label: "Nilai harga normal", value: rp(d.value), note: "Bukan uang keluar, hanya harga yang tidak ditagih" },
        { id: "dokter", label: "Paling banyak dari", value: top?.label ?? "Belum ada", note: top ? `${top.count} kali, ${rp(top.value)}` : "Belum ada dokter pada periode ini" },
      ]} />
      {d.rows.length === 0 ? (
        <p className="m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">Tidak ada yang diberikan gratis pada periode ini.</p>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2">
            <ReportTable caption="Per dokter" columns={[{ id: "nama", label: "Dokter" }, { id: "jumlah", label: "Kali", numeric: true }, { id: "nilai", label: "Harga normal", numeric: true }]} rows={groupRows(d.byDoctor)} />
            <ReportTable caption="Per alasan" columns={[{ id: "nama", label: "Alasan" }, { id: "jumlah", label: "Kali", numeric: true }, { id: "nilai", label: "Harga normal", numeric: true }]} rows={groupRows(d.byReason)} />
          </div>
          <DataTable caption="Daftar yang diberikan gratis" columns={COLUMNS} rows={d.rows} />
        </>
      )}
    </ListPage>
  );
}

export default function LaporanGratisPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
