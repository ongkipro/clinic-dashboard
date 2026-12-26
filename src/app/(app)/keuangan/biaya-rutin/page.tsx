// Biaya Rutin (0372): the months that wait for a person, what goes out in the next 30 days, and the costs that come back every month. Nothing here books itself.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { BranchSelect } from "../../../../components/shell/branch-select";
import type { DataColumn } from "../../../../components/templates/data-table";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { ListPage } from "../../../../components/templates/templates";
import { Announcement, Announcer } from "../../../../components/ui/announcer";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { ended, ready, type RoutineCost, upcoming } from "../../../../modules/expenses/routine";
import { rp } from "../biaya/labels";
import { loadRoutine, READERS } from "./data";
import { ConfirmSheet, CostSheet, SkipSheet } from "./forms";
import { dueText, monthName, PATH, shortDay, TITLE } from "./labels";
import { CashOutCard } from "./out-card";

export const metadata: Metadata = { title: TITLE };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const SUBTITLE = "Sewa, internet, dan biaya lain yang datang setiap bulan.";
const head = "m-0 text-base font-semibold text-foreground";
const none = "m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground";

async function Body({ searchParams }: Props) {
  const r = await loadRoutine(await searchParams);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "not-found") notFound();
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "biaya rutin", page: PATH, roles: [...READERS] as Role[], role: r.role }} />;
  if (r.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const { list, out, suppliers, ctx, branch } = r;
  const fixed = list.role === "manager";
  const now = ready(list);
  const soon = upcoming(list);
  const form = { ctx, branches: list.branches, branch: branch ?? "", fixed, categories: list.categories, today: list.today };
  const last = (c: RoutineCost) => c.done.find((d) => d.expense_id) ?? c.done[0]; // a month marked ahead without a cost is not the last one recorded
  const lastText = (c: RoutineCost) => { const d = last(c); return !d ? "Belum pernah" : `${monthName(d.month)}: ${d.expense_id ? (d.reversed ? "dibatalkan" : rp(d.amount ?? 0)) : `tanpa biaya, ${d.skip_reason}`}`; };
  const until = (c: RoutineCost) => (c.last_month ? `sampai ${monthName(c.last_month)}` : "terus berjalan");
  const state = (c: RoutineCost) => (ended(c) ? <StatusBadge tone="neutral">Selesai</StatusBadge> : now.some((x) => x.cost.id === c.id && x.late > 0) ? <StatusBadge tone="danger">Terlewat</StatusBadge>
    : now.some((x) => x.cost.id === c.id) ? <StatusBadge tone="warning">Siap dicatat</StatusBadge> : <StatusBadge tone="success">Berjalan</StatusBadge>);
  const costs = [...list.costs].sort((a, b) => Number(ended(a)) - Number(ended(b)));
  const cols: [DataColumn<RoutineCost>, ...DataColumn<RoutineCost>[]] = [
    { id: "nama", label: "Biaya", fill: true, cell: (c) => <ItemCell name={c.name} code={[c.category.name, !fixed && !branch && c.branch.name].filter(Boolean).join(" · ")} /> },
    { id: "tanggal", label: "Jatuh tempo", cell: (c) => `Tanggal ${c.day}, ${until(c)}` },
    { id: "terakhir", label: "Terakhir dicatat", cell: (c) => { const d = last(c); return d?.expense_id ? <a href={`/keuangan/biaya/${d.expense_id}`} className="font-medium text-primary underline underline-offset-2">{lastText(c)}</a> : lastText(c); } },
    { id: "status", label: "Status", cell: state },
    { id: "jumlah", label: "Jumlah biasanya", numeric: true, cell: (c) => <span className="font-medium whitespace-nowrap">{rp(c.amount)}</span> },
    ...(list.can_write ? [{ id: "aksi", label: "Aksi", cell: (c: RoutineCost) => <CostSheet {...form} cost={c} /> }] : []),
  ];
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "rows" }} actionSlot={list.can_write && <div className="flex min-w-0 flex-wrap items-center gap-2"><CostSheet {...form} /></div>}
      branch={!fixed && <BranchSelect all={ctx.b === ""} ctx={ctx} branches={list.branches} active={branch ?? ""} path={PATH} />}>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t4/page:grid-cols-2">
        <section aria-labelledby="siap" className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">
          <h2 id="siap" className={head}>Siap dicatat</h2>
          {now.length === 0 ? <p className={none}>{list.costs.length === 0 ? "Belum ada biaya rutin." : "Tidak ada biaya yang perlu dicatat sekarang."}</p> : (
            <ul aria-label="Biaya rutin yang siap dicatat" className="m-0 grid min-w-0 list-none gap-3 p-0">
              {now.map((x) => (
                <li key={`${x.cost.id}-${x.month}`} className="grid min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
                      <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{`${x.cost.name} ${monthName(x.month)}`}</h3>
                      <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{[x.cost.category.name, !fixed && x.cost.branch.name, `jatuh tempo ${shortDay(x.due_on)}`].filter(Boolean).join(" · ")}</p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-3">
                      <StatusBadge tone={x.late > 0 ? "danger" : x.late === 0 ? "warning" : "neutral"}>{dueText(x.late)}</StatusBadge>
                      <span className="tabular text-sm font-semibold">{rp(x.cost.amount)}</span>
                    </div>
                  </div>
                  {list.can_write && <div className="flex min-w-0 flex-wrap items-center gap-2"><ConfirmSheet ctx={ctx} r={x} suppliers={suppliers} /><SkipSheet ctx={ctx} r={x} /></div>}
                </li>
              ))}
            </ul>
          )}
          {soon.length > 0 && (
            <section aria-labelledby="berikutnya" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4">
              <h3 id="berikutnya" className="m-0 text-sm font-semibold">Berikutnya</h3>
              <p className="m-0 text-xs text-muted-foreground">Dicatat mulai 7 hari sebelum jatuh tempo. Bila tagihannya sudah tercatat di tempat lain, pilih Tidak Ada Biaya.</p>
              <ul aria-label="Biaya rutin berikutnya" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
                {soon.map((x) => (
                  <li key={`${x.cost.id}-${x.month}`} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-3 last:pb-0">
                    <span className="grid min-w-0 flex-[1_1_10rem] gap-0.5"><span className="text-sm font-medium [overflow-wrap:anywhere]">{x.cost.name}</span>
                      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[!fixed && !branch && x.cost.branch.name, `jatuh tempo ${shortDay(x.due_on)}`].filter(Boolean).join(" · ")}</span></span>
                    <span className="tabular text-sm">{rp(x.cost.amount)}</span>{list.can_write && <SkipSheet ctx={ctx} r={x} />}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>
        <CashOutCard out={out} rows />
      </div>
      {costs.length > 0 && (
        <section aria-labelledby="daftar" className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          <h2 id="daftar" className={head}>Semua biaya rutin</h2>
          <TableOrRows label="Biaya rutin" columns={cols} rows={costs} rowKey={(c) => c.id} row={(c) => (
            <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <span className="grid min-w-0 flex-[1_1_12rem] gap-0.5"><span className="text-sm font-medium [overflow-wrap:anywhere]">{c.name}</span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[c.category.name, !fixed && !branch && c.branch.name, `tanggal ${c.day}`, until(c), c.done.length > 0 && `terakhir ${lastText(c)}`].filter(Boolean).join(" · ")}</span></span>
              {state(c)}<span className="tabular text-sm font-medium">{rp(c.amount)}</span>{list.can_write && <CostSheet {...form} cost={c} />}
            </li>
          )} />
        </section>
      )}
    </ListPage>
  );
}

export default function BiayaRutinPage(props: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Announcer><Announcement />
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}><Body {...props} /></Suspense></Announcer>
    </main>
  );
}
