// Rekap Keluhan (VF-2, 0494): how many complaints of one month belong to each treatment, product and batch, beside how often it was given. Numbers only, no patient
// and nothing of a complaint. The manager and the responsible doctor read their branch, the owner the branch they pick.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BeresScene } from "../../../../components/art/scenes";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { TableOrRows, WorkRow } from "../../../../components/templates/rows";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import type { Role } from "../../../../auth/policy";
import { complaintRecap, type Recap } from "../../../../modules/clinical/complaints/followed";
import { DateSteps } from "../../jadwal/daftar/view";
import { readBranch } from "../../kepatuhan/branch-reader";
import { monthName, monthOf, monthOk, monthStep } from "../../kepatuhan/periods";
import { AskBranch } from "../../pembelian/frame";
import { RECAP_READERS } from "../labels";
import { batchText, share } from "./text";

export const metadata: Metadata = { title: "Rekap Keluhan" };
const TITLE = "Rekap Keluhan";
const PATH = "/keluhan/rekap";
const BACK = { label: "Keluhan", href: "/keluhan" };
type Q = Record<string, string | string[] | undefined>;
type Line = Recap["rows"][number];

const columns: [DataColumn<Line>, ...DataColumn<Line>[]] = [
  { id: "nama", label: "Tindakan atau produk", fill: true, cell: (r) => <span className="grid min-w-0"><span className="font-medium [overflow-wrap:anywhere]">{r.name}</span><span className="text-xs text-muted-foreground">{r.what === "tindakan" ? "Tindakan" : "Produk"}</span></span> },
  { id: "keluhan", label: "Keluhan", numeric: true, cell: (r) => r.complaints },
  { id: "diberikan", label: "Diberikan", numeric: true, cell: (r) => r.done },
  { id: "bagian", label: "Persentase", numeric: true, cell: share },
  { id: "terbuka", label: "Belum selesai", numeric: true, cell: (r) => (r.open === 0 ? "-" : r.open) },
  { id: "batch", label: "Batch", off: (r) => r.batches.length === 0, cell: (r) => <span className="grid min-w-0 [overflow-wrap:anywhere]">{r.batches.map((b) => <span key={`${b.item}${b.batch_no}`}>{batchText(b)}</span>)}</span> },
];

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const p = await readBranch(RECAP_READERS, typeof q.cabang === "string" ? q.cabang : undefined, async (db, b) => {
    const month = monthOf(typeof q.bulan === "string" ? q.bulan : undefined, b.today);
    return { month, r: await complaintRecap(db, month, b.branch.id) };
  });
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "Rekap Keluhan", page: PATH, roles: [...RECAP_READERS] as Role[], role: p.role }} />;
  if (p.kind === "no-branch") return <ListPage title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (p.kind === "choose") return <ListPage title={TITLE} back={BACK} state={{ kind: "rows" }}><AskBranch branches={p.branches} path={PATH} keep={{ bulan: typeof q.bulan === "string" ? q.bulan : undefined }} ask="Cabang mana yang ingin dilihat?" about="Rekap dibuat per cabang." /></ListPage>;
  const { month, r } = p.d;
  const bq = p.wide ? `&cabang=${p.branch.id}` : "";
  const to = (m: string) => (monthOk(m, p.today) ? `${PATH}?bulan=${m}${bq}` : undefined);
  return (
    <ListPage noun="tindakan atau produk" title={TITLE} back={BACK} subtitle={`Keluhan yang dilaporkan pada ${monthName(month)} di ${p.branch.name}, per tindakan, produk, dan batch.`}
      exportHref={r.total > 0 ? `${PATH}/ekspor?bulan=${month}&cabang=${p.branch.id}` : undefined}
      branch={<>
        <DateSteps prev={to(monthStep(month, -1))} next={to(monthStep(month, 1))} pick={{ by: "month", at: month, min: "2020-01", max: p.today.slice(0, 7), href: `${PATH}?bulan=TANGGAL${bq}` }}>{monthName(month)}</DateSteps>
        <BranchSelect ctx={p.ctx} branches={p.branches} active={p.branch.id} path={PATH} keep={{ bulan: month }} />
      </>}
      figures={r.total > 0 ? <KpiRow items={[
        { label: "Keluhan", value: String(r.total), basis: `${r.klinis} klinis, ${r.total - r.klinis} layanan` },
        { label: "Belum selesai", value: String(r.open), basis: "Masih ditangani" },
        { label: "Belum dikaitkan", value: String(r.unnamed), basis: "Tindakan atau produknya belum dipilih" },
      ]} /> : undefined}
      state={r.total === 0 ? { kind: "empty", art: <BeresScene />, message: `Tidak ada keluhan yang dilaporkan pada ${monthName(month)}.` }
        : r.rows.length === 0 ? { kind: "empty", message: "Belum ada keluhan yang dikaitkan dengan tindakan atau produk. Pilih di halaman keluhannya, bagian Terkait.", action: "Buka Keluhan", actionHref: "/keluhan" } : { kind: "rows" }}>
      <TableOrRows label={`Keluhan ${monthName(month)}`} columns={columns} rows={r.rows} rowKey={(x) => `${x.what}${x.item_id}`} row={(x) => (
        <WorkRow key={`${x.what}${x.item_id}`} name={x.name} detail={[x.what === "tindakan" ? "Tindakan" : "Produk", `${x.complaints} keluhan dari ${x.done} kali diberikan`, x.open > 0 && `${x.open} belum selesai`].filter(Boolean).join(" · ")}>
          {x.batches.length > 0 && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{x.batches.map(batchText).join("; ")}</p>}
        </WorkRow>
      )} />
    </ListPage>
  );
}

export default function RekapKeluhanPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <Suspense fallback={<ListPage title={TITLE} back={BACK} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>;
}
