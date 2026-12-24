// Biaya Operasional & Kas Kecil (UX-22 ▸ Biaya, 17:187, PR-79; T-084): the period's total (per branch), then its expenses with receipt and, for
// Belum Dibayar, the supplier payable; from t4 the list stands beside the open expense (../layout.tsx). Catat Biaya (owner, finance, a manager
// at the active branch) and Kategori Biaya (owner, finance) in the header. Readers: owner, finance, auditor tenant-wide, a manager at the active branch (DEC-097).
import { cn } from "cn";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import type { Role } from "../../../../../auth/policy";
import { type DataColumn, UntilTier } from "../../../../../components/templates/data-table";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../../components/templates/list-toolbar";
import { ItemCell } from "../../../../../components/templates/person";
import { TableOrRows } from "../../../../../components/templates/rows";
import { ListPage, type ListState, Row } from "../../../../../components/templates/templates";
import { StatusBadge } from "../../../../../components/ui/status-badge";
import type { ExpenseRow } from "../../../../../modules/expenses/expenses";
import { READERS, filters, type Filters, loadBiaya, today } from "../data";
import { CategoriesSheet, RecordForm } from "../forms";
import { day, FUNDING, PAYABLE, rp } from "../labels";
import { BiayaTotal } from "../total";
import { FormDateRangePicker } from "../../../../../components/ui/form-date";
import { FormSelect, FormCombobox } from "../../../../../components/ui/form-select";

const TITLE = "Biaya Operasional & Kas Kecil";
const SUBTITLE = "Pengeluaran klinik di luar pembelian stok, dengan bukti dan sumber dananya.";

const q = (f: Filters, over: Partial<Filters> = {}) => {
  const m = { ...f, ...over };
  const p = new URLSearchParams({ dari: m.from, sampai: m.to });
  if (m.branch) p.set("cabang", m.branch);
  if (m.category) p.set("kategori", m.category);
  if (m.funding) p.set("dana", m.funding);
  return `/keuangan/biaya?${p}`;
};

const status = (r: ExpenseRow) => r.state === "reversed" ? <StatusBadge tone="neutral">Dibatalkan</StatusBadge>
  : r.payable && <StatusBadge tone={PAYABLE[r.payable.state][1]}>{PAYABLE[r.payable.state][0]}</StatusBadge>;
const columns = (wide: boolean): [DataColumn<ExpenseRow>, ...DataColumn<ExpenseRow>[]] => [
  { id: "kategori", label: "Kategori", cell: (r) => <ItemCell name={r.category.name} code={<>{r.description}<UntilTier at="t3">{[wide && r.branch.name, !r.has_receipt && "Tanpa bukti"].filter(Boolean).join(" · ")}</UntilTier></>} href={`/keuangan/biaya/${r.id}`} /> },
  { id: "tanggal", label: "Tanggal", cell: (r) => <span className="whitespace-nowrap">{day(r.business_date)}</span> },
  ...(wide ? [{ id: "cabang", label: "Cabang", at: "t3" as const, cell: (r: ExpenseRow) => r.branch.name }] : []),
  { id: "dana", label: "Sumber dana", cell: (r) => <span className="flex flex-wrap items-center gap-x-2 gap-y-1">{FUNDING[r.funding]}{status(r)}</span> },
  { id: "bukti", label: "Bukti", at: "t3", cell: (r) => <span className="whitespace-nowrap">{r.has_receipt ? "Ada" : "Tidak ada"}</span> },
  { id: "jumlah", label: "Jumlah", numeric: true, cell: (r) => <span className={r.state === "reversed" ? "text-muted-foreground line-through" : undefined}>{rp(Number(r.amount))}</span> },
];

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const f = filters(await searchParams);
  const d = await loadBiaya(f);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "biaya operasional", page: "/keuangan/biaya", roles: [...READERS] as Role[], role: d.role }} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang aktif di Saya › Ganti Cabang." }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Filter tidak dapat dipakai.", clearHref: "/keuangan/biaya" }} />;
  const l = d.d;
  const wide = l.role !== "manager";
  const active = l.categories.filter((c) => c.active);
  const filtered = !!(f.category || f.funding || (wide && f.branch));
  const fundingChips = [{ label: "Semua", href: q(f, { funding: null }), active: !f.funding },
    ...Object.entries(FUNDING).map(([k, label]) => ({ label, href: q(f, { funding: k as Filters["funding"] }), active: f.funding === k }))];
  // This month to today is what the page opens with, and Dana is the chip row above: neither is an applied filter of this form.
  const [monthStart, now] = [`${today().slice(0, 8)}01`, today()];
  const applied: AppliedFilter[] = [];
  if (f.from !== monthStart || f.to !== now) applied.push({ label: `Periode: ${day(f.from)} – ${day(f.to)}`, clearHref: q(f, { from: monthStart, to: now }) });
  if (wide && f.branch) applied.push({ label: `Cabang: ${l.branches.find((b) => b.id === f.branch)?.name ?? "Cabang"}`, clearHref: q(f, { branch: null }) });
  if (f.category) applied.push({ label: `Kategori: ${l.categories.find((c) => c.id === f.category)?.name ?? "Kategori"}`, clearHref: q(f, { category: null }) });
  const known = (id: string | null) => (l.branches.some((b) => b.id === id) ? id : null);
  // The toolbar, the total and the writer sheets stay in every state of the list, so a filtered-empty or blocked one can still be refiltered,
  // and a recorder can add the first category or expense.
  const toolbar = (
    <form method="get" action="/keuangan/biaya" aria-label="Filter biaya" className={FILTER_FORM}>
      <FilterFields applied={applied} resetHref={l.rows.length > 0 ? "/keuangan/biaya" : undefined}>
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Periode
          <FormDateRangePicker defaultFrom={f.from} defaultTo={f.to} max={today()} />
        </label>
        {wide ? (
          <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Cabang
            <FormSelect name="cabang" defaultValue={f.branch ?? ""}>
              <option value="">Semua Cabang</option>
              {l.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </FormSelect>
          </label>
        ) : null}
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Kategori
          <FormCombobox name="kategori" defaultValue={f.category ?? ""} searchPlaceholder="Cari kategori…">
            <option value="">Semua Kategori</option>
            {l.categories.map((c) => <option key={c.id} value={c.id}>{c.active ? c.name : `${c.name} (nonaktif)`}</option>)}
          </FormCombobox>
        </label>
        {f.funding && <input type="hidden" name="dana" value={f.funding} />}
      </FilterFields>
    </form>
  );
  const state: ListState = l.rows.length > 0 ? { kind: "rows" }
    : filtered ? { kind: "filtered-empty", message: "Tidak ada biaya yang cocok dengan filter.", clearHref: q(f, { branch: null, category: null, funding: null }) }
    : l.can_record && active.length === 0 ? { kind: "blocked", reason: "Belum ada kategori biaya", unblock: l.can_categories ? "Tambahkan dulu lewat tombol Kategori Biaya" : "Keuangan atau Owner dapat menambahkan kategori" }
    : { kind: "empty", message: "Belum ada biaya di periode ini." };
  return (
    <ListPage pane as="section" title={TITLE} subtitle={SUBTITLE} filters={fundingChips} toolbar={toolbar} state={state} figures={<BiayaTotal f={f} l={l} />}
      actionSlot={(l.can_categories || (l.can_record && active.length > 0)) && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {l.can_categories && <CategoriesSheet ctx={d.ctx} categories={l.categories} />}
          {l.can_record && active.length > 0 && <RecordForm ctx={d.ctx} branches={l.branches} fixedBranch={wide ? null : l.branch_id} branch={known(f.branch) ?? known(d.ctx.b) ?? ""} categories={active} suppliers={d.suppliers} today={today()} />}
        </div>
      )}>
      <TableOrRows label="Daftar biaya" columns={columns(wide)} rows={l.rows} rowKey={(r) => r.id} row={(r) => (
        <Row key={r.id} href={`/keuangan/biaya/${r.id}`} title={r.category.name} badge={status(r)}
          trailing={<span className={cn("text-sm font-medium tabular-nums", r.state === "reversed" && "text-muted-foreground line-through")}>{rp(Number(r.amount))}</span>}
          subtitle={[day(r.business_date), wide && r.branch.name, FUNDING[r.funding], !r.has_receipt && "Tanpa bukti", r.description].filter(Boolean).join(" · ")} />
      )} />
    </ListPage>
  );
}

export default function DaftarBiaya({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <Suspense fallback={<ListPage pane as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}>
      <Body searchParams={searchParams} />
    </Suspense>
  );
}
