// Rekonsiliasi (UX-22 ▸ Rekon, PR-34; T-108). Presentational server component: the engine's report in, markup out; no data access
// (page.tsx and the `recon_report` reader land after T-107). Verdict first, then every difference with its document reference (by
// kind, what needs a person first), inter-branch clearing per day, handover exceptions, and the day × branch table of KPI vs ledger per metric. Days without
// activity and without differences collapse into one line so the table stays readable. Cards below a 48 em CONTAINER (so 200 % text
// reflows to cards, WCAG 1.4.10, as Ringkasan Shift), table at or above it.
// One state per screen via ListPage; unavailable reads "Belum tersedia", never Rp0. No clinical content.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { ShowMore } from "../../../../components/dashboard/section-card";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { TablePart } from "../../../../components/templates/table-part";
import { ListPage, Row as RowLink } from "../../../../components/templates/templates";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type Item, METRIC_LABEL, METRICS, type ReconReport, type Row } from "../../../../modules/accounting/recon/recon";
import { stuckText } from "../buku-besar/labels";
import { PeriodBar } from "../period-bar";
import { PlainRow } from "../plain-row";
import { amount, day, explain, HELP, KIND, period, refName, type RekonProps, signed, STATUS, UNAVAILABLE, VERDICT } from "./model";

const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm min-[700px]:p-6";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const h2 = "m-0 text-base font-semibold text-foreground";
const button = cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1 no-underline");

const NONE = "tidak ada"; // one side has no entry at all, which is not Rp0
const active = (r: Row) => r.status !== "cocok" || r.cells.some((c) => (c.fact ?? 0) !== 0 || (c.ledger ?? 0) !== 0);

function cellText(c: Row["cells"][number]) {
  if (c.status === "tidak_tersedia") return UNAVAILABLE;
  return c.difference === 0 ? amount(c.fact) : `${amount(c.fact)} / ${amount(c.ledger)}`;
}

const SHOWN = 10;
const GROUPS = ["stuck", "missing", "amount", "placement", "orphan", "queued", "timing"] as const; // what needs a person first, what settles itself last
function Items({ d, p }: { d: ReconReport; p: RekonProps }) {
  const name = (id: string) => p.scope.branches.find((b) => b.id === id)?.name ?? "Cabang";
  if (d.items.length === 0) return null;
  const where = (i: Item) => `${METRIC_LABEL[i.metric]} · ${name(i.branchId)}`;
  const key = (i: Item) => `${i.kind}-${i.metric}-${i.ref.kind}-${i.ref.id}-${i.branchId}-${i.day}-${i.entryId ?? i.eventId ?? ""}`;
  const columns: [DataColumn<Item>, ...DataColumn<Item>[]] = [
    { id: "dokumen", label: "Dokumen", fill: true, cell: (i) => <ItemCell name={i.kind === "timing" ? `${refName(i)}, dibukukan ${period(i.bookedPeriod ?? "")}` : refName(i)} code={where(i)} href={p.hrefFor(i.ref)} /> },
    { id: "tanggal", label: "Tanggal", cell: (i) => <span className="whitespace-nowrap">{day(i.day)}</span> },
    { id: "operasional", label: "Operasional", numeric: true, cell: (i) => (i.fact === null ? NONE : amount(i.fact)) },
    { id: "buku", label: "Buku besar", numeric: true, cell: (i) => (i.ledger === null ? NONE : amount(i.ledger)) },
    { id: "selisih", label: "Selisih", numeric: true, cell: (i) => <span className="font-medium whitespace-nowrap">{signed(i.difference)}</span> },
  ];
  const list = (label: string, rows: Item[]) => <TableOrRows label={label} columns={columns} rows={rows} rowKey={key} row={(i) => {
    const href = p.hrefFor(i.ref);
    const line = `${where(i)} · ${day(i.day)} · operasional ${i.fact === null ? NONE : amount(i.fact)} · buku besar ${i.ledger === null ? NONE : amount(i.ledger)}`;
    return href ? <RowLink key={key(i)} href={href} title={explain(i)} subtitle={line} /> : <PlainRow key={key(i)} title={explain(i)} subtitle={line} trailing="" />;
  }} />;
  return (
    <section aria-labelledby="rincian" className="grid min-w-0 gap-4">
      <h2 id="rincian" className={h2}>{`Rincian (${d.items.length})`}</h2>
      {GROUPS.map((k) => {
        const rows = d.items.filter((i) => i.kind === k);
        if (rows.length === 0) return null;
        return (
          <TablePart key={k} heading="h3" description={HELP[k]} title={<>{`${KIND[k]} (${rows.length})`}{k !== "timing" && <span className="font-normal tabular-nums text-muted-foreground">{`, selisih ${signed(rows.reduce((s, i) => s + i.difference, 0))}`}</span>}</>}>
            {list(KIND[k], rows.slice(0, SHOWN))}
            {rows.length > SHOWN && <ShowMore n={rows.length - SHOWN}><div className="pt-2">{list(`${KIND[k]}, lainnya`, rows.slice(SHOWN))}</div></ShowMore>}
          </TablePart>
        );
      })}
    </section>
  );
}

function Table({ d, p }: { d: ReconReport; p: RekonProps }) {
  const name = (id: string) => p.scope.branches.find((b) => b.id === id)?.name ?? "Cabang";
  const rows = d.rows.filter(active);
  const quiet = d.rows.length - rows.length;
  return (
    <TablePart id="harian" title="Per hari dan cabang" description="Satu angka: operasional dan buku besar sama. Dua angka: operasional / buku besar.">
      {rows.length === 0 ? <p role="status" className={muted}>Belum ada transaksi pada periode ini.</p> : (
        <div data-rows="" className="@container min-w-0">
          <div tabIndex={0} role="region" aria-label="Rekonsiliasi per hari dan cabang" data-slot="table-box" className="hidden min-w-0 overflow-x-auto rounded-[var(--radius-group)] border border-border bg-card focus-visible:outline-2 focus-visible:outline-ring @min-[40em]:block">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Angka operasional dibanding buku besar per hari dan cabang</caption>
              <thead><tr className="h-10 border-b border-border">{/* as templates/data-table.tsx */}
                <th scope="col" className="px-3 py-2 font-medium">Hari dan cabang</th>
                {METRICS.map((m) => <th key={m} scope="col" className="px-3 py-2 text-right font-medium">{METRIC_LABEL[m]}</th>)}
                <th scope="col" className="px-3 py-2 font-medium">Status</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.day}-${r.branchId}`} data-row={`${r.day}:${r.branchId}`} data-status={r.status} className="border-b border-border last:border-b-0">
                    <th scope="row" className="h-13 px-3 py-2 font-medium whitespace-nowrap">{day(r.day)}{" "}<span className="block text-xs font-normal text-muted-foreground">{name(r.branchId)}</span></th>
                    {r.cells.map((c) => <td key={c.metric} data-cell={c.status} className={cn("tabular px-3 py-2 text-right", c.status === "selisih" && "font-semibold")}>{cellText(c)}</td>)}
                    <td className="px-3 py-2"><StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul aria-label="Rekonsiliasi per hari dan cabang" data-slot="row-list" className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 @min-[40em]:hidden">
            {rows.map((r) => (
              <li key={`${r.day}-${r.branchId}`} className="grid min-w-0 gap-2 px-4 py-3 text-sm">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{`${day(r.day)} · ${name(r.branchId)}`}</span>
                  <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>
                </div>
                <dl className="m-0 grid gap-y-1">
                  {r.cells.map((c) => (
                    <div key={c.metric} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                      <dt className="text-xs text-muted-foreground">{METRIC_LABEL[c.metric]}</dt>
                      <dd className="tabular m-0 text-right">{cellText(c)}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </div>
      )}
      {quiet > 0 && <p className={muted}>{`${quiet} baris lain tanpa transaksi dan tanpa selisih tidak ditampilkan.`}</p>}
    </TablePart>
  );
}

export function Rekon(p: RekonProps) {
  const title = "Rekonsiliasi";
  const s = p.scope;
  const bar = <PeriodBar action={s.action} from={s.from} to={s.to} today={s.today} branches={s.branches} branch={s.branch} />;
  const subtitle = "Apakah catatan operasional sama dengan buku besar, per hari dan cabang.";
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} subtitle={subtitle} toolbar={bar} state={p.state} />;
  const d = p.state.data;
  const v = VERDICT[d.verdict];
  const name = (id: string) => s.branches.find((b) => b.id === id)?.name ?? "Cabang";
  return (
    <ListPage as={p.as} title={title} subtitle={subtitle} toolbar={bar} state={{ kind: "rows" }}>
      <section aria-labelledby="hasil" data-verdict={d.verdict} className={panel}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id="hasil" className={h2}>{s.period}</h2>
          <StatusBadge tone={v.tone}>{v.label}</StatusBadge>
          <Link href={p.ledgerHref} className={cn(button, "min-[700px]:ml-auto")}>Jurnal & Buku Besar<ChevronRight aria-hidden="true" className="size-4" /></Link>
        </div>
        {d.unavailable.map((u) => <p key={`${u.metric}-${u.branchId}`} className={muted}>{`${METRIC_LABEL[u.metric]}${u.branchId ? ` · ${name(u.branchId)}` : ""}: ${u.reason}`}</p>)}
        {d.stuck > 0 && <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">{stuckText(d.stuck)}</p>}
        <p className={muted}>Angka buku besar masih sementara sampai pemetaan akun disetujui penanggung jawab keuangan klinik.</p>
        {p.payoutHref && <p className={muted}>Pencairan QRIS, EDC, paylater atau voucher salah ketik? <Link href={p.payoutHref} className="font-medium text-primary underline underline-offset-2">Batalkan di Mutasi Pembayaran</Link>, lalu catat lagi.</p>}
      </section>

      <Items d={d} p={p} />

      {/* from t4 the day table is the page and the two short lists stand at its right; before that they stand above it, the long one in two columns */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-[minmax(0,1fr)_minmax(20em,26em)]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 @t4/page:col-start-2 @t4/page:row-start-1">
        <section aria-labelledby="kliring" className={panel}>
          <h2 id="kliring" className={h2}>Kliring antarcabang</h2>
          {d.clearing.length === 0 ? <p className={muted}>Tidak ada transaksi antarcabang.</p> : (
            <ul className="m-0 grid list-none divide-y divide-border p-0 @t2/page:@max-t4/page:grid-cols-2 @t2/page:@max-t4/page:gap-x-8 @t2/page:@max-t4/page:divide-y-0 @t2/page:@max-t4/page:[&>li]:py-2!">
              {d.clearing.map((c) => (
                <li key={c.day} data-clearing={c.day} data-net={c.net} className="grid min-w-0 gap-1.5 py-3 first:pt-0 last:pb-0">
                  {/* the net is tenant-wide; only the selected branches' legs are listed (none: the difference sits at other branches) */}
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="font-medium">{`${day(c.day)}${c.byBranch.length ? "" : " · di cabang lain"}`}</span>
                    {c.net === 0 ? <StatusBadge tone="success">Seimbang</StatusBadge> : <StatusBadge tone="danger">{`Tidak seimbang ${signed(c.net)}`}</StatusBadge>}
                  </div>
                  {c.byBranch.length > 0 && (
                    <dl className="m-0 grid min-w-0 gap-1">
                      {c.byBranch.map((b) => <div key={b.branchId} className="flex min-w-0 flex-wrap justify-between gap-x-3"><dt className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{name(b.branchId)}</dt><dd className="tabular m-0 ml-auto">{signed(b.amount)}</dd></div>)}
                    </dl>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="penyerahan" className={panel}>
          <h2 id="penyerahan" className={h2}>Selisih penyerahan produk</h2>
          {/* the rule only when there is something to act on; the all-clear is one line (V3 P2) */}
          {d.exceptions.length === 0 ? <p className={muted}>Tidak ada produk diserahkan yang belum ditagih.</p> : (
            <>
              <ul className="m-0 grid list-none gap-1 p-0">
                {d.exceptions.map((h) => (
                  <li key={h.branchId} data-handover={h.branchId}>{`${name(h.branchId)} · ${h.unlinked} tanpa tautan · ${h.fractional} pecahan`}</li>
                ))}
              </ul>
              <p className={muted}>Belum tercatat di layanan selesai maupun di buku besar.</p>
              <Link href={`/keuangan/buku-besar/penyerahan?dari=${d.from}&sampai=${d.to}`} className={cn(button, "justify-self-start")}>Buka Produk Belum Ditagih<ChevronRight aria-hidden="true" className="size-4" /></Link>
            </>
          )}
        </section>
        {d.unbilled.length > 0 && (
          <section aria-labelledby="tanpa-tagihan" className={panel}>
            <h2 id="tanpa-tagihan" className={h2}>Tindakan tanpa tagihan</h2>
            <ul className="m-0 grid list-none gap-1 p-0">
              {d.unbilled.map((u) => <li key={u.branchId} data-unbilled={u.branchId}>{`${name(u.branchId)} · ${u.treatments} tindakan · ${u.days.map(day).join(", ")}`}</li>)}
            </ul>
            <p className={muted}>Sudah selesai, tetapi tagihan yang membayarnya tidak diketahui. Belum tercatat di layanan selesai, buku besar dan komisi.</p>
          </section>
        )}
        {d.unsplit.length > 0 && (
          <section aria-labelledby="refund-penuh" className={panel}>
            <h2 id="refund-penuh" className={h2}>Refund yang terlalu banyak mengurangi pendapatan</h2>
            <ul className="m-0 grid list-none gap-1 p-0">
              {d.unsplit.map((u) => <li key={u.branchId} data-unsplit={u.branchId}>{`${name(u.branchId)} · ${u.refunds} refund · ${amount(u.amount)} · ${u.days.map(day).join(", ")}`}</li>)}
            </ul>
            <p className={muted}>Refund lama untuk item yang baru sebagian diberikan. Nilai ini seharusnya mengurangi kewajiban layanan, bukan pendapatan. Sampaikan ke akuntan.</p>
          </section>
        )}
      </div>

      <div className="min-w-0 @t4/page:col-start-1 @t4/page:row-start-1"><Table d={d} p={p} /></div>
      </div>
    </ListPage>
  );
}
