// Laporan ▸ Laporan Paket (PF-8): read before a new package or promo. Per package, or per package and month of sale: sold, used, asleep, ended with sessions left, finished, bought
// again, still owed. A number opens the names behind it; from there the package itself opens in Paket & Saldo.
import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { type DataColumn, DataTable, UntilTier } from "../../../../components/templates/data-table";
import { ItemCell, PersonCell } from "../../../../components/templates/person";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import { FormNotice } from "../../../../components/ui/form-notice";
import { LinkTabs } from "../../../../components/ui/link-tabs";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { mayOpen } from "../../../../lib/may-open";
import { rupiah } from "../../../../modules/approvals/inbox";
import { FATES, type Fate, type PackageMonth, type PackagePerson, perPackage, type Sums, total } from "../../../../modules/reporting/packages";
import { LIMIT_REACHED } from "../../keuangan/export-refusal";
import { dayText } from "../../lead/labels";
import { monthName } from "../../staf/kehadiran/labels";
import { BACK } from "../notes";
import { address, type Asked, asked, FATE, loadPackages, PATH, type Q, READERS, TITLE } from "./data";

export const metadata: Metadata = { title: TITLE };
const link = "font-medium text-primary underline underline-offset-2";
const num = new Intl.NumberFormat("id-ID");
const monthOf = (m: string | null) => (m ? monthName(m) : "Dari sistem lama");
const TONE: Record<Fate, "neutral" | "warning" | "success"> = { running: "neutral", asleep: "warning", ended: "warning", finished: "success", cancelled: "neutral" };
const SHOWN = 200;
const share = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : "");

type Row = Sums & { item_id: string; name: string; month?: string | null };
function Packages({ rows, a, months }: { rows: PackageMonth[]; a: Asked; months: boolean }) {
  const lines: Row[] = months ? rows : perPackage(rows);
  const go = (r: Row, fate: Fate | null) => address({ item: r.item_id, fate, month: months ? r.month ?? "lama" : null, branch: a.branch });
  const zero = <span className="text-muted-foreground">0</span>;
  const n = (r: Row, fate: Fate, v: number) => (v > 0 ? <Link prefetch={false} className={link} href={go(r, fate)} aria-label={`${v} ${FATE[fate].toLowerCase()}, ${r.name}`}>{num.format(v)}</Link> : zero);
  const t = total(rows);
  const columns: [DataColumn<Row>, ...DataColumn<Row>[]] = [
    { id: "paket", label: "Paket", cell: (r) => (
      <ItemCell name={r.name} href={go(r, null)} code={<>
        {months && <span className="block">{monthOf(r.month ?? null)}</span>}
        <UntilTier at="t4">{`${num.format(r.used)} dari ${num.format(r.sessions)} sesi dipakai`}</UntilTier>
        <UntilTier at="t3">{[r.asleep > 0 && `${num.format(r.asleep)} lama tidak dipakai`, r.ended > 0 && `${num.format(r.ended)} berakhir dengan sisa`, r.again > 0 && `${num.format(r.again)} beli lagi`].filter(Boolean).join(" · ")}</UntilTier>
      </>} />
    ) },
    { id: "terjual", label: "Terjual", numeric: true, total: num.format(t.sold), cell: (r) => num.format(r.sold) },
    { id: "sesi", label: "Sesi dipakai", numeric: true, at: "t4", total: <>{`${num.format(t.used)} dari ${num.format(t.sessions)}`}<span className="block text-xs font-normal text-muted-foreground">{share(t.used, t.sessions)}</span></>, cell: (r) => <>{`${num.format(r.used)} dari ${num.format(r.sessions)}`}{r.sessions > 0 && <span className="block text-xs text-muted-foreground">{share(r.used, r.sessions)}</span>}</> },
    { id: "tidur", label: FATE.asleep, numeric: true, at: "t3", total: num.format(t.asleep), cell: (r) => n(r, "asleep", r.asleep) },
    { id: "berakhir", label: FATE.ended, numeric: true, at: "t3", total: num.format(t.ended), cell: (r) => n(r, "ended", r.ended) },
    { id: "habis", label: FATE.finished, numeric: true, total: num.format(t.finished), cell: (r) => n(r, "finished", r.finished) },
    { id: "lagi", label: "Beli lagi", numeric: true, at: "t3", total: t.finished > 0 ? `${num.format(t.again)} dari ${num.format(t.finished)}` : zero, cell: (r) => (r.finished > 0 ? `${num.format(r.again)} dari ${num.format(r.finished)}` : zero) },
    { id: "utang", label: "Masih terutang", numeric: true, total: rupiah(t.owed), cell: (r) => rupiah(r.owed) },
  ];
  return <DataTable caption={months ? "Paket per bulan jual" : "Paket yang dijual"} rows={lines} rowKey={(r) => `${r.item_id}|${r.month}`} columns={columns} />;
}

function People({ all, a, role, branches }: { all: PackagePerson[]; a: Asked; role: string; branches: boolean }) {
  const inMonth = all.filter((p) => !a.month || (a.month === "lama" ? p.month === null : p.month === a.month));
  const rows = inMonth.filter((p) => !a.fate || p.fate === a.fate);
  const open = mayOpen(role, "/kasir/paket-saldo");
  const has = FATES.filter((f) => f === a.fate || inMonth.some((p) => p.fate === f));
  return (
    <>
      <LinkTabs variant="pills" label="Keadaan paket" items={[{ label: "Semua", href: address({ ...a, fate: null }), active: !a.fate, count: inMonth.length }, ...has.map((f) => ({ label: FATE[f], href: address({ ...a, fate: f }), active: a.fate === f, count: inMonth.filter((p) => p.fate === f).length }))]} />
      {rows.length === 0 ? <p className="m-0 rounded-[var(--radius-group)] border border-border bg-card p-6 text-sm text-muted-foreground">Tidak ada paket untuk filter ini. <Link className={link} href={address({ item: a.item, branch: a.branch })}>Hapus Filter</Link></p> : (
        <DataTable caption="Pemilik paket" rows={rows.slice(0, SHOWN)} rowKey={(p) => p.id} columns={[
          { id: "pasien", label: "Pasien", cell: (p) => <PersonCell name={p.name} href={open ? `/kasir/paket-saldo/${p.patient_id}` : undefined} detail={<>{p.mrn}<UntilTier at="t3">{`${p.month ? `Dibeli ${dayText(p.sold_on)}` : "Dari sistem lama"} · ${p.last_on ? `terakhir dipakai ${dayText(p.last_on)}` : "belum pernah dipakai"} · berlaku sampai ${dayText(p.last_day)}`}</UntilTier>{branches && <UntilTier at="t5">{p.branch}</UntilTier>}</>} /> },
          { id: "dibeli", label: "Dibeli", at: "t3", cell: (p) => (p.month ? dayText(p.sold_on) : "Di sistem lama") },
          { id: "sesi", label: "Sesi dipakai", numeric: true, cell: (p) => `${p.used} dari ${p.sessions}` },
          { id: "terakhir", label: "Terakhir dipakai", at: "t3", cell: (p) => <>{p.last_on ? dayText(p.last_on) : "Belum pernah"}{p.next_on && <span className="block text-xs text-muted-foreground">{`Janji ${dayText(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(p.next_on)))}`}</span>}</> },
          { id: "akhir", label: "Berlaku sampai", at: "t3", cell: (p) => dayText(p.last_day) },
          { id: "keadaan", label: "Keadaan", cell: (p) => <><StatusBadge tone={TONE[p.fate]}>{FATE[p.fate]}</StatusBadge>{p.fate === "finished" && p.again && <span className="mt-0.5 block text-xs text-muted-foreground">Sudah beli lagi</span>}</> },
          ...(branches ? [{ id: "cabang", label: "Cabang", at: "t5" as const, cell: (p: PackagePerson) => p.branch }] : []),
          { id: "utang", label: "Masih terutang", numeric: true, cell: (p) => rupiah(p.owed) },
        ]} />
      )}
      {rows.length > SHOWN && <p className="m-0 text-sm text-muted-foreground">{`${SHOWN} paket terbaru dari ${num.format(rows.length)}. Pilih keadaan lain untuk mempersempit.`}</p>}
    </>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  const q = await searchParams;
  const a = asked(q);
  const d = await loadPackages(a);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: "laporan paket", page: PATH, roles: [...READERS], role: d.role }} />;
  const branch = <BranchSelect all ctx={{ b: "" }} branches={d.branches} active={a.branch ?? ""} path={PATH} keep={Object.fromEntries(new URLSearchParams(address({ ...a, branch: null }).split("?")[1] ?? ""))} />;
  if (d.people) {
    const own = d.rows.filter((r) => r.item_id === a.item);
    return (
      <ListPage as="section" title={own[0]?.name ?? TITLE} back={{ label: TITLE, href: address({ months: !!a.month, branch: a.branch }) }} subtitle={a.month ? `Dijual ${a.month === "lama" ? "di sistem lama" : monthName(a.month)}.` : "Semua yang pernah dijual."}
        toolbar={d.branches.length > 1 ? <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2">{branch}</div> : undefined}
        state={d.people.length === 0 ? { kind: "empty", message: "Belum ada yang membeli paket ini." } : { kind: "rows" }}>
        <People all={d.people} a={a} role={d.role} branches={d.branches.length > 1 && !a.branch} />
      </ListPage>
    );
  }
  const t = total(d.rows);
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle="Paket yang terjual, dipakai, dan masih terutang kepada pasien."
      tabsLabel="Tampilan" tabs={[{ label: "Per Paket", href: address({ branch: a.branch }), active: !a.months }, { label: "Per Bulan Jual", href: address({ branch: a.branch, months: true }), active: a.months }]}
      secondary={d.rows.length ? [{ label: "Unduh", href: address({ branch: a.branch }, `${PATH}/unduh`), icon: <Download aria-hidden="true" />, download: true }] : []}
      toolbar={d.branches.length > 1 ? <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-2">{branch}</div> : undefined}
      state={d.rows.length === 0 ? { kind: "empty", message: a.branch ? "Belum ada paket yang dijual di cabang ini." : "Belum ada paket yang dijual." } : { kind: "rows" }}>
      {q.ekspor === "batas" && <FormNotice answer={{ error: LIMIT_REACHED }} />}
      <KpiRow items={[
        { label: "Paket terjual", value: num.format(t.sold), basis: `Senilai ${rupiah(t.price)}${t.cancelled ? `, di luar ${num.format(t.cancelled)} yang dibatalkan` : ""}` },
        { label: "Sesi dipakai", value: share(t.used, t.sessions) || "-", basis: `${num.format(t.used)} dari ${num.format(t.sessions)} sesi` },
        { label: "Lama tidak dipakai", value: num.format(t.asleep), basis: "Masih ada sesi, lebih dari 60 hari tidak dipakai" },
        { label: "Masih terutang", value: rupiah(t.owed), basis: "Sudah dibayar pasien, belum dikerjakan" },
      ]} />
      <Packages rows={d.rows} a={a} months={a.months} />
      <p className="m-0 max-w-[80ch] text-xs leading-relaxed text-muted-foreground">Paket yang dipakai bersama dihitung sekali, pada pembelinya. Beli lagi: pasien membeli paket apa pun sebelum atau paling lambat 60 hari setelah sesi terakhirnya. {a.branch || d.role === "manager" ? "Cabang adalah cabang yang menjual." : "Yang masih terutang sama dengan utang paket di Buku Besar."}</p>
    </ListPage>
  );
}

export default function LaporanPaketPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense></main>;
}
