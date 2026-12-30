// Per-person breakdown of a commission batch (0669, DEC-099 amendment): every earning and adjustment behind one staff member's
// figures in any batch state, for owner, finance and auditor (record number only, masked for auditor; never a patient name).
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../../../../auth/policy";
import { type DataColumn, DataTable, Pager } from "../../../../../../../components/templates/data-table";
import { ItemCell } from "../../../../../../../components/templates/person";
import { type Kpi, KpiRow, ListPage } from "../../../../../../../components/templates/templates";
import { LoadingList } from "../../../../../../../components/ui/states";
import type { BatchItem } from "../../../../../../../modules/commission/commission";
import { BATCH_READERS, loadBatchPerson } from "../../../../data";
import { CAUSE, day, HALF, month, rp, TYPE, value } from "../../../../labels";

export const metadata: Metadata = { title: "Rincian Komisi" };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const link = "font-medium text-primary underline underline-offset-2 whitespace-nowrap";

type Props = { params: Promise<{ id: string; staf: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const columns: [DataColumn<BatchItem>, ...DataColumn<BatchItem>[]] = [
  {
    id: "layanan",
    label: "Layanan",
    fill: true,
    cell: (r) => (
      <ItemCell
        name={r.item ?? "Tidak tercatat"}
        code={[TYPE[r.type] ?? r.type, r.mrn, r.branch, r.part === "debt" && "masuk utang lama"].filter(Boolean).join(" · ")}
      />
    ),
  },
  { id: "tanggal", label: "Tanggal", cell: (r) => <span className="whitespace-nowrap">{day(r.at, r.timezone)}</span> },
  {
    id: "tagihan",
    label: "Tagihan",
    cell: (r) => (r.invoice ? <Link href={`/kasir/${r.invoice.id}`} className={link}>{r.invoice.number ?? "Tagihan"}</Link> : "Tanpa tagihan"),
  },
  {
    id: "dasar",
    label: "Dasar",
    cell: (r) =>
      r.part === "earned"
        ? r.rule?.kind === "fixed"
          ? "Tetap"
          : rp(Number(r.basis ?? 0))
        : `Penyesuaian: ${CAUSE[r.cause ?? ""] ?? r.cause ?? ""}`,
  },
  { id: "aturan", label: "Aturan", cell: (r) => (r.part === "earned" && r.rule ? value(r.rule) : "-") },
  { id: "komisi", label: "Komisi", numeric: true, cell: (r) => <span className="font-medium">{rp(Number(r.amount))}</span> },
];

async function Body({ params, searchParams }: Props) {
  const { id, staf } = await params;
  const sp = await searchParams;
  const hal = typeof sp.hal === "string" && /^[1-9]\d{0,3}$/.test(sp.hal) ? Number(sp.hal) : 1;
  const res = await loadBatchPerson(id, staf, hal);
  if (res.kind === "redirect") redirect(res.to);
  if (res.kind === "forbidden") {
    return <ListPage as="section" title="Rincian Komisi" state={{ kind: "permission", object: "rincian komisi", page: "/komisi", roles: [...BATCH_READERS] as Role[], role: res.role }} />;
  }
  if (res.kind !== "ok") notFound();

  const { batch: b, staff, line, total, page } = res.d;
  const gross = Number(line.gross);
  const adjustments = Number(line.adjustments);
  const net = Number(line.net_payable);
  const lowered = line.lowered === null || line.lowered === undefined ? null : Number(line.lowered);
  // before 0269 a correction lowered the batch itself: there was no old debt with its own limit
  const rows = lowered === null ? res.d.rows.map((r) => (r.part === "debt" ? { ...r, part: "lowered" as const } : r)) : res.d.rows;
  const [carriedIn, carriedOut] = [Number(line.carry_forward_in), Number(line.carry_forward_out)];
  const recovered = line.recovered === null || line.recovered === undefined ? null : Number(line.recovered);

  const items: Kpi[] = lowered !== null
    ? [
        { label: "Komisi", value: rp(gross), basis: "sebelum potongan" },
        ...(lowered !== 0 ? [{ label: "Penurunan", value: rp(-lowered), basis: "koreksi atas komisi di batch ini" }] : []),
        ...(recovered ? [{ label: "Potongan utang lama", value: rp(-recovered), basis: "dari batch sebelumnya" }] : []),
        { label: "Dibayarkan", value: rp(net), basis: "sebelum pajak" },
        ...(carriedOut !== 0 ? [{ label: "Sisa utang", value: rp(carriedOut), basis: "dibawa ke batch berikutnya" }] : []),
      ]
    : [
        { label: "Komisi", value: rp(gross), basis: "sebelum potongan" },
        ...(adjustments !== 0 ? [{ label: "Penyesuaian", value: rp(adjustments), basis: "koreksi dan refund" }] : []),
        // the same parts and signs as on the batch page: komisi + penyesuaian + bawaan + dibawa = dibayarkan
        ...(carriedIn !== 0 ? [{ label: "Bawaan bulan lalu", value: rp(-carriedIn), basis: "dari batch sebelumnya" }] : []),
        ...(carriedOut !== 0 ? [{ label: "Dibawa ke bulan berikutnya", value: rp(carriedOut), basis: "dipotong dari batch berikutnya" }] : []),
        { label: "Dibayarkan", value: rp(net), basis: "sebelum pajak" },
      ];

  const hasDebt = rows.some((r) => r.part === "debt") || (recovered ?? 0) > 0;
  const from = (page - 1) * 50;

  return (
    <ListPage
      as="section"
      noun="transaksi"
      title={`Rincian Komisi ${staff}`}
      subtitle={`Batch ${month(b.period)}, ${total} transaksi.`}
      back={{ label: "Batch Komisi", href: `/komisi/batch/${id}` }}
      secondary={b.state === "paid" ? [{ label: "Lihat Slip", href: `/komisi/batch/${id}/slip/${staf}` }] : undefined}
      figures={<KpiRow items={items} />}
      state={rows.length === 0 ? { kind: "empty", message: "Tidak ada transaksi baru untuk orang ini di batch ini. Angkanya dari utang lama." } : { kind: "rows" }}
    >
      <DataTable caption="Rincian komisi" from="64em" rows={rows} rowKey={(r) => r.id} columns={columns} />
      {b.state === "draft" && <p className={muted}>Angka sementara, masih bisa berubah sampai batch diajukan.</p>}
      {hasDebt && <p className={muted}>{`Koreksi atas komisi yang sudah pernah dibayar masuk utang lama. ${HALF}`}</p>}
      <p className={muted}>Angka di sini sebelum pajak penghasilan.</p>
      {total > 50 && <Pager text={`Baris ${from + 1} sampai ${from + rows.length} dari ${total}.`} pages={{ current: page, count: Math.ceil(total / 50), href: (n) => `/komisi/batch/${id}/rincian/${staf}?hal=${n}` }} />}
    </ListPage>
  );
}

export default function RincianKomisiPage({ params, searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
