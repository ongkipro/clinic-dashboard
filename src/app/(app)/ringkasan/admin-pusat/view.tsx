// Ringkasan Admin Pusat (UX-57, PR-33g; T-115), on the shared dashboard kit. Presentational server component: four counts, then setup
// completeness per branch (each gap named, with Lengkapi to the exact section; this is the role's own work, so it is never collapsed),
// then pending configuration beside what waits for the Owner (19 §2.1 order; both stand at the right of the branches on a wide page, cells.ts). States other than ready stay with ListPage. Layout follows
// the CONTAINER, not the viewport (200 % text). PR-63: no money, price, commission or patient / clinical figure exists in the props.
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { AttentionStrip } from "../../../../components/dashboard/attention-strip";
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { type CellLayout, DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows } from "../../../../components/dashboard/page";
import { SectionCard, ShowMore } from "../../../../components/dashboard/section-card";
import { DashboardSkeleton } from "../../../../components/dashboard/skeleton";
import { ListPage } from "../../../../components/templates/templates";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { attentionItems } from "../owner/model";
import { CELLS, LOADING } from "./cells";
import { type AdminHomeProps, type BranchSetup, type Pending, TZ } from "./model";

const muted = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const go = "inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary";
const nf = new Intl.NumberFormat("id-ID");

function BranchCard({ b }: { b: BranchSetup }) {
  const done = b.issues.length === 0;
  return (
    <li data-branch={b.id} data-complete={done} className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 @t4/page:p-6">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <h3 className="m-0 min-w-0 text-base font-semibold leading-6 text-foreground [overflow-wrap:anywhere]">{b.name}</h3>
        {done ? <StatusBadge tone="success">Lengkap</StatusBadge> : <StatusBadge tone="warning">{`${b.issues.length} belum lengkap`}</StatusBadge>}
      </div>
      <p className={muted}>{`${b.code} · ${TZ[b.timezone] ?? b.timezone} · ${b.published ? "Tayang di situs" : "Belum tayang di situs"}`}</p>
      {!done && (
        <ul aria-label={`Yang belum lengkap di ${b.name}`} className="m-0 grid list-none divide-y divide-border border-t border-border p-0">
          {b.issues.map((i) => (
            <li key={i.key} data-issue={i.key} className="min-w-0">
              {/* T-115 mount defect (200 % text): the text and "Lengkapi" wrap onto their own lines in a narrow card instead of squeezing the text to a letter per line */}
              <Link href={i.href} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1 text-sm text-foreground no-underline hover:underline">
                <span className="min-w-[min(100%,12em)] flex-1 [overflow-wrap:break-word]">{i.text}</span>
                <span className={go}>Lengkapi<span className="sr-only"> {i.text} di {b.name}</span><ChevronRight aria-hidden="true" className="size-4" /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href={b.href} className={cn(go, "mt-auto min-h-[var(--target)] self-start no-underline hover:underline")}>Buka cabang<span className="sr-only"> {b.name}</span><ChevronRight aria-hidden="true" className="size-4" /></Link>
    </li>
  );
}

// Across, by the number of branches and the room of the cell: the last row is always filled (a clinic has 1 to 5 branches; more simply
// continue three across), up to the frame.
function branchCols(n: number) {
  if (n === 1) return "";
  if (n === 2) return "@min-[40em]:grid-cols-2";
  if (n === 4) return "@min-[40em]:grid-cols-2 @min-[104em]:grid-cols-4";
  return cn("@min-[40em]:grid-cols-2 @max-[56em]:[&>li:last-child:nth-child(odd)]:col-span-2 @max-[40em]:[&>li:last-child:nth-child(odd)]:col-span-1",
    n === 5 ? "@min-[56em]:grid-cols-6 @min-[56em]:[&>li]:col-span-2 @min-[56em]:[&>li:nth-child(n+4)]:col-span-3" : "@min-[56em]:grid-cols-3");
}

const waitingCount = (rows: readonly Pending[]) => rows.reduce((n, r) => n + (r.n ?? 1), 0);
const LIST = 5; // rows of a list shown at once; the rest open in place
function PendingRows({ label, rows }: { label: string; rows: readonly Pending[] }) {
  return (
    <ul aria-label={label} className="m-0 grid list-none divide-y divide-border p-0">
      {rows.map((r) => (
        <li key={r.key} className="min-w-0">
          <Link href={r.href} className="flex min-h-[var(--target)] min-w-0 items-center justify-between gap-3 py-2.5 text-foreground no-underline hover:underline">
            <span className="grid min-w-0"><span className="text-sm font-medium [overflow-wrap:anywhere]">{r.title}</span><span className={muted}>{r.subtitle}</span></span>
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
function PendingCard({ id, title, rows }: { id: string; title: string; rows: Pending[] }) {
  return (
    <SectionCard id={id} title={`${title} (${nf.format(waitingCount(rows))})`}>
      <PendingRows label={title} rows={rows.slice(0, LIST)} />
      {rows.length > LIST && <ShowMore n={rows.length - LIST}><PendingRows label={`${title}, lanjutan`} rows={rows.slice(LIST)} /></ShowMore>}
    </SectionCard>
  );
}

export function AdminHome(p: AdminHomeProps) {
  const title = "Ringkasan Admin Pusat"; // the menu label and 19:33 page name (F1-24)
  if (p.state.kind === "loading") return <DashboardSkeleton as={p.as ?? "main"} title={title} kpis={4} short cells={LOADING} />;
  if (p.state.kind !== "ready") return <ListPage as={p.as} title={title} state={p.state} />;
  const d = p.state.data;
  if (d.branches.length === 0) {
    return <ListPage as={p.as} title={title} state={{ kind: "empty", message: "Belum ada cabang.", action: "Tambah Cabang", actionHref: "/pengaturan/cabang" }} />;
  }
  const incomplete = d.branches.filter((b) => b.issues.length > 0).length;
  const gaps = d.branches.reduce((n, b) => n + b.issues.length, 0);
  // an empty list is the 0 already in its count card, so it gets no card of its own
  const waiting = d.pendingConfig.length + d.waitingOwner.length > 0;
  const lists = waiting && (
    <>
      {d.pendingConfig.length > 0 && <PendingCard id="konfigurasi" title="Yang masih ditunggu" rows={d.pendingConfig} />}
      {d.waitingOwner.length > 0 && <PendingCard id="menunggu-owner" title="Menunggu Owner" rows={d.waitingOwner} />}
    </>
  );
  const branches = (
    <section aria-labelledby="cabang" className="grid min-w-0">
      <h2 id="cabang" className="sr-only">Kelengkapan cabang</h2>
      <ul aria-label="Status cabang" className={cn("m-0 grid min-w-0 list-none grid-cols-[minmax(0,1fr)] items-stretch gap-4 p-0", branchCols(d.branches.length))}>
        {d.branches.map((b) => <BranchCard key={b.id} b={b} />)}
      </ul>
    </section>
  );
  const figures = (
    <KpiGrid label="Yang perlu dilengkapi" cols={4}>
      <KpiCard id="cabang" label="Cabang belum lengkap" value={`${nf.format(incomplete)} dari ${nf.format(d.branches.length)}`} note={incomplete === 0 ? `Semua ${nf.format(d.branches.length)} cabang lengkap` : undefined} />
      <KpiCard id="hal" label="Hal belum lengkap" value={nf.format(gaps)} />
      <KpiCard id="tertunda" label="Yang masih ditunggu" value={nf.format(waitingCount(d.pendingConfig))} />
      <KpiCard id="owner" label="Menunggu Owner" value={nf.format(d.waitingOwner.length)} />
    </KpiGrid>
  );
  const all: { key: string; cell: CellLayout; body: React.ReactNode }[] = [
    { key: "angka", cell: CELLS.figures, body: !waiting && figures },
    { key: "cabang", cell: CELLS.branches, body: branches },
    { key: "daftar", cell: CELLS.lists, body: lists },
  ];
  const cells = fillRows(all.filter((c) => c.body).map(({ cell, ...c }) => ({ ...c, ...cell })));
  return (
    <DashboardPage as={p.as}>
      <DashboardHeader title={title} scope="Semua Cabang · Kelengkapan data dan pengaturan" />
      <AttentionStrip items={attentionItems(d.attention)} />
      {waiting && figures}
      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>
    </DashboardPage>
  );
}
