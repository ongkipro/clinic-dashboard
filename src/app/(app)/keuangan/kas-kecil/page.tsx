// Kas Kecil (P13, rulebook 86; N10): the balance per branch, the cash on its way to the bank, what came in and went out, the moves with their slip, the
// counts. Owner and finance work for every branch, a manager for the active one; the auditor reads.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { type DataColumn, Pager, pageOf } from "../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../components/templates/person";
import { TableOrRows } from "../../../../components/templates/rows";
import { TablePart } from "../../../../components/templates/table-part";
import { ListPage } from "../../../../components/templates/templates";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { PeriodNotice } from "../../../../components/ui/period-notice";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { StatusBadge } from "../../../../components/ui/status-badge";
import type { CashMove, PettyBranch, PettyCount, PettyRow } from "../../../../modules/accounting/cash/cash";
import { Figures } from "../figures";
import { monthToDate } from "../period";
import { PlainRow } from "../plain-row";
import { loadKas, READERS } from "./data";
import { type Branch, CountSheet, DepositSheet, DrawerSheet, FillSheet, ReverseSheet } from "./forms";
import { COUNT_STATE, day, instant, placeOf, routeOf, rp, signedRp, SUBTITLE, termLabel, TITLE } from "./labels";

export const metadata: Metadata = { title: "Kas Kecil" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const link = "font-medium text-primary underline underline-offset-2";
const none = "m-0 py-2 text-center text-sm text-muted-foreground";
const Part = ({ id, title, note, children }: { id: string; title: string; note?: string; children: React.ReactNode }) => (
  <TablePart id={id} title={title} description={note}>{children}</TablePart>
);

async function Body({ searchParams }: Props) {
  const sp = await searchParams;
  const r = await loadKas(sp);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "not-found") notFound();
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kas kecil", page: "/keuangan/kas-kecil", roles: [...READERS] as Role[], role: r.role }} />;
  if (r.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  const { d, f, ctx, today } = r;
  const fixed = d.role === "manager";
  const one = d.branches.length === 1 ? d.branches[0] : null;
  const name = (id: string) => d.branches.find((b) => b.id === id)?.name ?? "Cabang";
  const branches: Branch[] = d.branches.map((b) => ({ id: b.id, name: b.name, book: b.book, transit: b.transit, pending: !!b.pending, drawers: b.drawers }));
  const at = f.branch ?? (ctx.b || null); // the branch shown: the one picked here, else the header's
  const common = { ctx, branches, fixed, branch: at ?? "", today };
  const month = monthToDate(today);
  const applied: AppliedFilter[] = [];
  if (f.from !== month.from || f.to !== month.to) applied.push({ label: `Periode: ${day(f.from)} – ${day(f.to)}`, clearHref: f.branch ? `/keuangan/kas-kecil?cabang=${f.branch}` : "/keuangan/kas-kecil" });
  // 25 rows of each list, every list with a page of its own; the balances above come from the ledger, not from the rows.
  const pages = { hal: pageOf(d.rows, sp.hal, 25), pindah: pageOf(d.moves, sp.pindah, 25), hitung: pageOf(d.counts, sp.hitung, 25) };
  const pager = (key: keyof typeof pages, id: string) => {
    const href = (n: number) => `/keuangan/kas-kecil?${new URLSearchParams([...(f.branch ? [["cabang", f.branch]] : []), ...(applied.length > 0 ? [["dari", f.from], ["sampai", f.to]] : []),
      ...(Object.keys(pages) as (keyof typeof pages)[]).map((k) => [k, String(k === key ? n : pages[k].current)]).filter(([k, n]) => n !== "1" || k === key)])}#${id}`;
    return pages[key].text && <Pager text={pages[key].text} pages={{ current: pages[key].current, count: pages[key].count, href }} />;
  };
  const toolbar = (
    <form method="get" action="/keuangan/kas-kecil" aria-label="Filter kas kecil" className={FILTER_FORM}>
      {f.branch && <input type="hidden" name="cabang" value={f.branch} />}
      <FilterFields applied={applied} resetHref="/keuangan/kas-kecil">
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Periode<FormDateRangePicker defaultFrom={f.from} defaultTo={f.to} max={today} /></label>
      </FilterFields>
      <PeriodNotice from={f.from} to={f.to} />
    </form>
  );
  const state = (b: PettyBranch) => (!b.start ? <StatusBadge tone="neutral">Belum mulai</StatusBadge> : b.pending ? <StatusBadge tone="warning">Selisih menunggu</StatusBadge> : (b.book ?? 0) < 0 ? <StatusBadge tone="danger">Minus, hitung ulang</StatusBadge> : <StatusBadge tone="success">Berjalan</StatusBadge>);
  const book = (b: PettyBranch) => (b.book === null ? "Belum ada saldo" : rp(b.book));
  const branchCols: [DataColumn<PettyBranch>, ...DataColumn<PettyBranch>[]] = [
    { id: "cabang", label: "Cabang", fill: true, cell: (b) => <ItemCell name={b.name} code={b.last_count ? `Dihitung ${instant(b.last_count)}` : "Belum pernah dihitung"} href={`/keuangan/kas-kecil?cabang=${b.id}&dari=${f.from}&sampai=${f.to}`} /> },
    { id: "status", label: "Status", cell: state },
    { id: "setor", label: "Menunggu disetor", numeric: true, cell: (b) => rp(b.transit) },
    { id: "saldo", label: "Saldo", numeric: true, cell: (b) => <span className="font-medium">{book(b)}</span> },
  ];
  // an expense by its own name; a place of ours in lower case; a supplier or a person as written
  const what = (x: PettyRow) => { const p = placeOf(x.label); return !p ? termLabel(x.term) : x.source_kind === "expense" ? p : `${x.amount < 0 ? "Ke" : "Dari"} ${p === x.label ? p : p.toLowerCase()}`; };
  const rowCols: [DataColumn<PettyRow>, ...DataColumn<PettyRow>[]] = [
    { id: "ket", label: "Keterangan", fill: true, cell: (x) => <ItemCell name={what(x)} code={[what(x) !== termLabel(x.term) && termLabel(x.term), !one && name(x.branch_id)].filter(Boolean).join(" · ") || undefined} href={x.source_kind === "expense" ? `/keuangan/biaya/${x.source_id}` : undefined} /> },
    { id: "tanggal", label: "Tanggal", cell: (x) => <span className="whitespace-nowrap">{day(x.day)}</span> },
    { id: "jumlah", label: "Jumlah", numeric: true, cell: (x) => <span className="font-medium whitespace-nowrap">{signedRp(x.amount)}</span> },
  ];
  const route = routeOf;
  const detail = (m: CashMove) => [m.reversal_of && "Catatan balik", m.shift_id && "Dari shift kasir", m.drawer_of && `laci ${m.drawer_of}`, m.received_by ? `diterima ${m.received_by}` : `oleh ${m.by}`, m.reference, m.note, !one && name(m.branch_id)].filter(Boolean).join(" · ");
  const open = (m: CashMove) => d.can_write && !m.reversed && !m.reversal_of && !m.shift_id;
  const moveCols: [DataColumn<CashMove>, ...DataColumn<CashMove>[]] = [
    { id: "arah", label: "Dari dan ke", fill: true, cell: (m) => <ItemCell name={route(m)} code={detail(m)} /> },
    { id: "tanggal", label: "Tanggal", cell: (m) => <span className="whitespace-nowrap">{day(m.day)}</span> },
    { id: "slip", label: "Slip", cell: (m) => (m.has_receipt ? <a href={`/keuangan/kas-kecil/slip/${m.id}`} className={link} target="_blank" rel="noreferrer">Lihat</a> : m.reversed ? "Dibatalkan" : "Tidak ada") },
    { id: "jumlah", label: "Jumlah", numeric: true, cell: (m) => <span className={m.reversed ? "text-muted-foreground line-through" : "font-medium"}>{rp(m.amount)}</span> },
    ...(d.can_write ? [{ id: "aksi", label: "Aksi", cell: (m: CashMove) => (open(m) ? <ReverseSheet ctx={ctx} move={m.id} what={`${route(m)} ${rp(m.amount)}`} /> : null) }] : []),
  ];
  const countText = (c: PettyCount) => (c.book === null ? rp(c.counted) : c.counted === c.book ? rp(c.counted) : `${rp(c.counted)}, selisih ${signedRp(c.counted - c.book)}`);
  const pending = d.branches.filter((b) => b.pending);
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} toolbar={toolbar} state={{ kind: "rows" }}
      branch={!fixed && <BranchSelect all={ctx.b === ""} ctx={ctx} branches={r.menu} active={at ?? ""} path="/keuangan/kas-kecil" keep={{ dari: f.from, sampai: f.to }} />}
      actionSlot={d.can_write && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <CountSheet {...common} /><DrawerSheet {...common} /><DepositSheet {...common} /><FillSheet {...common} />
        </div>
      )}>
      <Figures items={one ? [
        { id: "saldo", label: "Saldo kas kecil", value: book(one), note: one.start ? "Hari ini" : "Mulai dengan Hitung Kas Kecil" },
        { id: "setor", label: "Menunggu disetor ke bank", value: rp(one.transit), note: "Uang shift yang belum ada slipnya" },
        { id: "hitung", label: "Hitungan terakhir", value: one.last_count ? day(new Date(one.last_count).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" })) : "Belum ada", note: one.pending ? "Selisih menunggu persetujuan" : "Hitung sedikitnya sebulan sekali" },
      ] : [
        { id: "saldo", label: "Saldo kas kecil", value: rp(d.branches.reduce((t, b) => t + (b.book ?? 0), 0)), note: `${d.branches.filter((b) => b.start).length} dari ${d.branches.length} cabang sudah mulai` },
        { id: "setor", label: "Menunggu disetor ke bank", value: rp(d.branches.reduce((t, b) => t + b.transit, 0)), note: "Semua cabang" },
      ]} />
      {pending.map((b) => (
        <p key={b.id} role="status" className={muted}>{`${b.name}: dihitung ${rp(b.pending!.counted)}, seharusnya ${rp(b.pending!.book)}. Menunggu persetujuan. `}{["owner", "manager"].includes(d.role) && <Link href={`/persetujuan/${b.pending!.approval_id}`} className={link}>Buka di Persetujuan</Link>}</p>
      ))}
      {!one && <TableOrRows label="Saldo per cabang" columns={branchCols} rows={d.branches} rowKey={(b) => b.id} row={(b) => <PlainRow key={b.id} title={b.name} subtitle={`Menunggu disetor ${rp(b.transit)}`} trailing={book(b)} />} />}
      {/* from t5 what came in and went out, with the counts under it, stands beside what was moved */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-2">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Part id="h-mutasi" title="Uang masuk dan keluar" note="Biaya, pembayaran pemasok, dan komisi tunai dari kas kecil masuk ke daftar ini dengan sendirinya.">
        {d.rows.length === 0 ? <p role="status" className={none}>Belum ada uang masuk atau keluar di periode ini.</p>
          : <TableOrRows label="Uang masuk dan keluar" columns={rowCols} rows={pages.hal.rows} rowKey={(x) => `${x.source_id}-${x.term}-${x.branch_id}`} row={(x) => <PlainRow key={`${x.source_id}-${x.term}-${x.branch_id}`} title={what(x)} subtitle={[what(x) !== termLabel(x.term) && termLabel(x.term), day(x.day), !one && name(x.branch_id)].filter(Boolean).join(" · ")} trailing={signedRp(x.amount)} />} />}
        {pager("hal", "h-mutasi")}
      </Part>
      <Part id="h-hitung" title="Hitungan">
        {d.counts.length === 0 ? <p role="status" className={none}>Belum ada hitungan di periode ini.</p> : (
          <ul data-rows="" aria-label="Hitungan kas kecil" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {pages.hitung.rows.map((c) => (
              <li key={c.id} className="grid min-w-0 gap-1 px-4 py-3">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1"><span className="text-sm font-medium tabular-nums [overflow-wrap:anywhere]">{countText(c)}</span><StatusBadge tone={COUNT_STATE[c.state].tone}>{COUNT_STATE[c.state].label}</StatusBadge></span>
                <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{[instant(c.at), c.by, !one && name(c.branch_id), c.reason].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        )}
        {pager("hitung", "h-hitung")}
      </Part>
      </div>
      <Part id="h-pindah" title={d.moves.length > 0 ? `Pemindahan uang (${d.moves.length})` : "Pemindahan uang"} note="Dari laci kasir, ke bank, dan dari bank.">
        {d.moves.length === 0 ? <p role="status" className={none}>Belum ada pemindahan uang di periode ini.</p>
          : <Disclosure summary="Lihat pemindahan uang" open={sp.pindah !== undefined || undefined}><div className="grid min-w-0 gap-3"><TableOrRows label="Pemindahan uang" columns={moveCols} rows={pages.pindah.rows} rowKey={(m) => m.id} row={(m) => (
            <li key={m.id} className="grid min-w-0 gap-2 px-4 py-3">
              <span className="flex min-w-0 flex-wrap justify-between gap-x-3"><span className="text-sm font-medium [overflow-wrap:anywhere]">{route(m)}</span><span className={m.reversed ? "text-sm tabular-nums text-muted-foreground line-through" : "text-sm font-medium tabular-nums"}>{rp(m.amount)}</span></span>
              <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{`${day(m.day)} · ${detail(m)}${m.reversed ? " · Dibatalkan" : ""}`}</span>
              {(m.has_receipt || open(m)) && <span className="flex flex-wrap items-center gap-3">{m.has_receipt && <a href={`/keuangan/kas-kecil/slip/${m.id}`} className={`${link} text-sm`} target="_blank" rel="noreferrer">Lihat slip</a>}{open(m) && <ReverseSheet ctx={ctx} move={m.id} what={`${route(m)} ${rp(m.amount)}`} />}</span>}
            </li>
          )} />{pages.pindah.text && <div className="px-[16px]">{pager("pindah", "h-pindah")}</div>}</div></Disclosure>}
      </Part>
      </div>
    </ListPage>
  );
}

export default function KasKecilPage({ searchParams }: Props) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense>
    </main>
  );
}
