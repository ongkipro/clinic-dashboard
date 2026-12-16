// Page templates (NAV-4, NAV-5, NAV-7; 10 State Copy Patterns; Hybrid shadcn/ui Admin).
// Pages pass data and copy; the templates fix the shape. Server components, except where
// a slot is client.
import { cn } from "cn";
import { ChevronRight, Download, History, Search, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { buttonVariants } from "../ui/button";
import { Card, CardContent } from "../ui/card";
import { LinkTabs } from "../ui/link-tabs";
import { BlockedState, LoadingList, PermissionState } from "../ui/states";
import { StatusBadge, type StatusTone } from "../ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";

export type ListState =
  | { kind: "loading" }
  | { kind: "empty"; message: string; action?: string; actionHref?: string }
  | { kind: "filtered-empty"; message: string; clearHref: string }
  | { kind: "error"; message: string; retryHref: string }
  | { kind: "blocked"; reason: string; unblock: string }
  | { kind: "permission"; object: string }
  | { kind: "rows" };

export type ListPageProps = {
  title: string;
  primaryAction?: { label: string; href: string };
  search?: { name: string; label: string; value?: string; action: string; keep?: Record<string, string> };
  filters?: { label: string; href: string; active?: boolean }[];
  sort?: { label: string; href: string; active?: boolean }[];
  // The accessible name of the `sort` chip group (D-35): "Urutkan" unless the chips are a status filter ("Status").
  sortLabel?: string;
  columns?: { id: string; label: string; visible: boolean }[];
  columnsAction?: string;
  bulkActions?: { label: string; href: string }[];
  selectedCount?: number;
  exportHref?: string;
  state: ListState;
  children?: React.ReactNode;
  as?: "main" | "section";
};

export function PageTitle({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: { label: string; href: string };
}) {
  return (
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="grid min-w-0 gap-0.5">
        <h1 className="m-0 min-w-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]">
          {title}
        </h1>
        {subtitle && (
          <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</p>
        )}
      </div>
      {action && (
        <Link
          href={action.href}
          className={cn(buttonVariants({ variant: "default", size: "default" }), "no-underline")}
        >
          {action.label}
        </Link>
      )}
    </header>
  );
}

function Chips({ label, items }: { label: string; items: { label: string; href: string; active?: boolean }[] }) {
  return <LinkTabs label={label} items={items} ariaCurrent="true" />;
}

function StateView({ state }: { state: Exclude<ListState, { kind: "rows" }> }) {
  switch (state.kind) {
    case "loading":
      return <LoadingList />;
    case "empty":
      return (
        <Card role="status" className="gap-3 p-4">
          <p className="m-0 text-sm text-muted-foreground">{state.message}</p>
          {state.action && state.actionHref && (
            <div>
              <Link
                href={state.actionHref}
                className={cn(buttonVariants({ variant: "default", size: "sm" }), "no-underline")}
              >
                {state.action}
              </Link>
            </div>
          )}
        </Card>
      );
    case "filtered-empty":
      return (
        <Card role="status" className="gap-3 p-4">
          <p className="m-0 text-sm text-muted-foreground">{state.message}</p>
          <div>
            <Link
              href={state.clearHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}
            >
              Hapus Filter
            </Link>
          </div>
        </Card>
      );
    case "error":
      return (
        <Card role="alert" className="gap-3 border-destructive/30 bg-danger-soft/55 p-4">
          <p className="m-0 text-sm font-medium text-destructive">{state.message}</p>
          <div>
            <Link
              href={state.retryHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}
            >
              Coba Lagi
            </Link>
          </div>
        </Card>
      );
    case "blocked":
      return <BlockedState reason={state.reason} unblock={state.unblock} />;
    case "permission":
      return <PermissionState object={state.object} />;
  }
}

export function ListPage(p: ListPageProps) {
  const Root = p.as ?? "main";
  if (p.state.kind === "permission") {
    return (
      <Root className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
        <PageTitle title={p.title} />
        <StateView state={p.state} />
      </Root>
    );
  }
  return (
    <Root className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={p.title} action={p.primaryAction} />
      {(p.search || p.exportHref || p.columns) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {p.search && (
            <form role="search" method="get" action={p.search.action} className="flex min-w-0 flex-[1_1_16rem] max-w-md">
              {Object.entries(p.search.keep ?? {}).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              <label className="flex h-9 max-md:min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg border border-input bg-background px-3 text-muted-foreground shadow-xs focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/25">
                <Search aria-hidden="true" className="size-4 shrink-0" />
                <input
                  type="search"
                  name={p.search.name}
                  defaultValue={p.search.value}
                  aria-label={p.search.label}
                  placeholder={p.search.label}
                  className="h-full min-w-0 flex-1 border-0 bg-transparent text-base md:text-sm text-foreground outline-none"
                />
              </label>
            </form>
          )}
          {p.columns && (
            <details className="relative hidden min-[700px]:block">
              <summary className={cn(buttonVariants({ variant: "outline", size: "sm" }), "list-none cursor-pointer")}>
                <SlidersHorizontal aria-hidden="true" className="size-4 text-muted-foreground" />
                Kolom
              </summary>
              <form
                method="get"
                action={p.columnsAction ?? ""}
                className="absolute right-0 z-20 mt-1.5 grid min-w-56 gap-2 rounded-lg border border-border bg-popover p-3 shadow-md"
              >
                <fieldset className="m-0 grid gap-1 border-0 p-0">
                  <legend className="sr-only">Pilih kolom</legend>
                  {p.columns.map((c) => (
                    <label
                      key={c.id}
                      className="flex min-h-8 max-md:min-h-[44px] cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted"
                    >
                      <input type="checkbox" name="kolom" value={c.id} defaultChecked={c.visible} className="size-4 accent-primary" />
                      {c.label}
                    </label>
                  ))}
                </fieldset>
                <button type="submit" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  Terapkan
                </button>
              </form>
            </details>
          )}
          {p.exportHref && (
            <Link
              href={p.exportHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}
            >
              <Download aria-hidden="true" className="size-4 text-muted-foreground" />
              Ekspor
            </Link>
          )}
        </div>
      )}
      {p.filters && p.filters.length > 0 && <Chips label="Tampilan tersimpan" items={p.filters} />}
      {p.sort && p.sort.length > 0 && <Chips label={p.sortLabel ?? "Urutkan"} items={p.sort} />}
      {p.state.kind === "rows" ? (
        <>
          {p.bulkActions && p.bulkActions.length > 0 && (p.selectedCount ?? 0) > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-primary/25 bg-accent/50 px-3 py-2">
              <span className="text-sm font-medium text-foreground">{p.selectedCount} dipilih</span>
              <Chips label="Aksi untuk yang dipilih" items={p.bulkActions} />
            </div>
          )}
          {p.children}
        </>
      ) : (
        <StateView state={p.state} />
      )}
    </Root>
  );
}

// Bordered grouped list with drill-in rows.
export function RowList({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul
      aria-label={label}
      className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs"
    >
      {children}
    </ul>
  );
}

// A row is one link (title + subtitle); extra content such as a VisitTrack sits outside
// the link so the link's accessible name stays short.
export function Row({
  href,
  title,
  subtitle,
  trailing,
  children,
}: {
  href: string;
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="relative transition-colors hover:bg-muted/40">
      <Link
        href={href}
        className="flex min-h-[var(--target)] min-w-0 items-center gap-3 px-4 py-2.5 text-foreground no-underline after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        {/* Title + trailing wrap inside their own box (10rem basis, HYG-AUDIT-70): at 390 px with 200 % text the badges move
            under the title instead of squeezing it to one syllable per line, while the chevron stays at the right edge. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="grid min-w-0 flex-[1_1_10rem] gap-0.5">
            <span className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{title}</span>
            {subtitle && (
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{subtitle}</span>
            )}
          </div>
          {trailing}
        </div>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Link>
      {children && <div className="min-w-0 px-4 pb-3 pr-10 pt-0.5">{children}</div>}
    </li>
  );
}

export type DetailPageProps = {
  title: string;
  subtitle?: string;
  status?: { tone: StatusTone; label: string };
  primaryAction?: { label: string; href: string };
  sections: { id: string; label: string; content: React.ReactNode }[];
  timeline?: { at: string; label: string; detail?: string }[];
  related?: { label: string; href: string }[];
  auditHref?: string;
  children?: React.ReactNode;
  as?: "main" | "section";
};

const fmt = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });

function safeDate(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : fmt.format(d);
}

export function DetailPage(p: DetailPageProps) {
  const Root = p.as ?? "main";
  const uid = useId();
  // The side column exists only when it has something to show; otherwise the sections take the full width (no empty 320 px gap).
  const aside = p.timeline !== undefined || (p.related?.length ?? 0) > 0 || Boolean(p.auditHref);
  return (
    <Root className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <header className="grid min-w-0 gap-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]">
                {p.title}
              </h1>
              {p.status && <StatusBadge tone={p.status.tone}>{p.status.label}</StatusBadge>}
            </div>
            {p.subtitle && <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">{p.subtitle}</p>}
          </div>
          {p.primaryAction && (
            <Link
              href={p.primaryAction.href}
              className={cn(buttonVariants({ variant: "default", size: "default" }), "no-underline")}
            >
              {p.primaryAction.label}
            </Link>
          )}
        </div>
        {p.children}
      </header>
      <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5", aside && "min-[1180px]:grid-cols-[minmax(0,1fr)_320px]")}>
        <div className="grid min-w-0 content-start gap-5">
          {p.sections.length > 1 && (
            <nav
              aria-label="Bagian"
              className="hidden flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/75 p-1 min-[700px]:inline-flex justify-self-start"
            >
              {p.sections.map((s) => (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  className="inline-flex h-8 max-md:min-h-[44px] items-center rounded-md px-3 text-sm font-medium text-muted-foreground no-underline transition-colors hover:bg-background hover:text-foreground"
                >
                  {s.label}
                </a>
              ))}
            </nav>
          )}
          {p.sections.map((s) => (
            <section key={s.id} id={s.id} aria-labelledby={`${uid}-${s.id}`} className="grid min-w-0 gap-2 scroll-mt-20">
              <h2 id={`${uid}-${s.id}`} className="m-0 text-base font-semibold text-foreground">
                {s.label}
              </h2>
              <Card className="p-0">
                <CardContent className="p-4">{s.content}</CardContent>
              </Card>
            </section>
          ))}
        </div>
        {aside && <aside className="grid min-w-0 content-start gap-5" aria-label="Riwayat dan data terkait">
          {p.timeline && (
            <section aria-labelledby={`${uid}-riwayat`} className="grid gap-2">
              <h2 id={`${uid}-riwayat`} className="m-0 flex items-center gap-2 text-base font-semibold text-foreground">
                <History aria-hidden="true" className="size-4 text-muted-foreground" /> Riwayat
              </h2>
              {p.timeline.length === 0 ? (
                <Card className="p-4">
                  <p className="m-0 text-sm text-muted-foreground">Belum ada riwayat.</p>
                </Card>
              ) : (
                <ol className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
                  {p.timeline.map((t, i) => (
                    <li key={i} className="grid gap-0.5 px-4 py-3">
                      <time dateTime={t.at} className="tabular text-xs text-muted-foreground">
                        {safeDate(t.at)}
                      </time>
                      <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{t.label}</span>
                      {t.detail && (
                        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t.detail}</span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
          {p.related && p.related.length > 0 && (
            <section aria-labelledby={`${uid}-terkait`} className="grid gap-2">
              <h2 id={`${uid}-terkait`} className="m-0 text-base font-semibold text-foreground">
                Data terkait
              </h2>
              <RowList label="Data terkait">
                {p.related.map((r) => (
                  <Row key={`${r.href}|${r.label}`} href={r.href} title={r.label} />
                ))}
              </RowList>
            </section>
          )}
          {p.auditHref && (
            <Link
              href={p.auditHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start no-underline")}
            >
              <History aria-hidden="true" className="size-4 text-muted-foreground" /> Lihat jejak audit
            </Link>
          )}
        </aside>}
      </div>
    </Root>
  );
}

// Reports (NAV-7, 19 §2.13): KPI header first; shadcn Table at >= 700 px, cards below.
export type Kpi = {
  label: string;
  value: string;
  delta?: { direction: "naik" | "turun" | "tetap"; text: string };
  basis: string;
};
export type ReportColumn = { id: string; label: string; numeric?: boolean };

export function KpiRow({ items }: { items: Kpi[] }) {
  return (
    <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3">
      {items.map((k) => (
        <div
          key={k.label}
          className="grid min-w-0 content-between gap-1.5 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs"
        >
          <dt className="text-xs font-medium text-muted-foreground">{k.label}</dt>
          <dd className="tabular m-0 text-2xl font-bold leading-8 tracking-tight text-foreground [overflow-wrap:anywhere]">
            {k.value}
          </dd>
          {k.delta && (
            <dd
              className={cn(
                "m-0 text-xs font-medium",
                k.delta.direction === "naik"
                  ? "text-success"
                  : k.delta.direction === "turun"
                    ? "text-destructive"
                    : "text-muted-foreground",
              )}
            >
              <span aria-hidden="true">
                {k.delta.direction === "naik" ? "▲ " : k.delta.direction === "turun" ? "▼ " : "■ "}
              </span>
              <span className="sr-only">
                {k.delta.direction === "tetap" ? "Tetap" : k.delta.direction === "naik" ? "Naik" : "Turun"}{" "}
              </span>
              {k.delta.text}
            </dd>
          )}
          <dd className="m-0 text-xs text-muted-foreground">{k.basis}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReportTable({
  caption,
  columns,
  rows,
  kpis,
  empty = "Tidak ada data untuk periode ini.",
}: {
  caption: string;
  columns: [ReportColumn, ...ReportColumn[]];
  rows: Record<string, string>[];
  kpis?: Kpi[];
  empty?: string;
}) {
  if (rows.length === 0) {
    return (
      <section aria-label={caption} className="grid min-w-0 gap-4">
        {kpis && <KpiRow items={kpis} />}
        <Card role="status" className="p-4">
          <p className="m-0 text-sm text-muted-foreground">{empty}</p>
        </Card>
      </section>
    );
  }
  return (
    <section aria-label={caption} className="grid min-w-0 gap-4">
      {kpis && <KpiRow items={kpis} />}
      <div
        tabIndex={0}
        role="region"
        aria-label={caption}
        className="hidden min-w-0 overflow-hidden rounded-[var(--radius-group)] border border-border bg-card shadow-xs focus-visible:outline-2 focus-visible:outline-ring min-[700px]:block"
      >
        <Table>
          <caption className="sr-only">{caption}</caption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((c) => (
                <TableHead key={c.id} scope="col" className={cn(c.numeric && "text-right")}>
                  {c.label}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                {columns.map((c, j) =>
                  j === 0 ? (
                    <th key={c.id} scope="row" className="px-3 py-2.5 text-left text-sm font-medium text-foreground">
                      {r[c.id]}
                    </th>
                  ) : (
                    <TableCell key={c.id} className={cn(c.numeric && "tabular text-right")}>
                      {r[c.id]}
                    </TableCell>
                  ),
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <ul aria-label={caption} className="m-0 grid list-none gap-2.5 p-0 min-[700px]:hidden">
        {rows.map((r, i) => (
          <li
            key={i}
            className="grid gap-2 rounded-[var(--radius-group)] border border-border bg-card p-3.5 shadow-xs"
          >
            <p className="m-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{r[columns[0].id]}</p>
            <dl className="m-0 grid gap-y-1">
              {columns.slice(1).map((c) => (
                <div key={c.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
                  <dt className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.label}</dt>
                  <dd className={cn("m-0 min-w-0 text-right text-sm [overflow-wrap:anywhere]", c.numeric && "tabular")}>
                    {r[c.id]}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}
