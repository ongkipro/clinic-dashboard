// Laporan ▸ Laba per Cabang (PF-4): what each branch kept in a month, branch beside branch, or twelve months of one branch across. From the ledger, for the owner at the end
// of a month and before a branch is opened or closed. A month without a salary or rent says so, because its result looks better than it is.
import { connection } from "next/server";
import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import { FormNotice } from "../../../../components/ui/form-notice";
import { Notice } from "../../../../components/ui/notice";
import { rupiah } from "../../../../modules/approvals/inbox";
import { missing, type Profit, profitOf } from "../../../../modules/reporting/profit";
import { DateSteps } from "../../jadwal/daftar/view";
import { LIMIT_REACHED } from "../../keuangan/export-refusal";
import { addMonths, monthName } from "../../staf/kehadiran/labels";
import { BACK } from "../notes";
import { type Asked, address, asked, loadProfit, monthTable, PATH, type Q, READERS, TITLE, yearTable } from "./data";
import { ProfitTable } from "./table";

export const metadata: Metadata = { title: TITLE };
const link = "font-medium text-primary underline underline-offset-2";
const KIND = { salary: "Gaji", rent: "Sewa" } as const;
const short = (m: string) => new Intl.DateTimeFormat("id-ID", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
const thousands = (n: number) => new Intl.NumberFormat("id-ID").format(Math.round(n / 1000)).replace("-", "−");
const percent = (part: number, of: number) => (of > 0 ? `${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 }).format((part / of) * 100).replace("-", "−")}% dari pendapatan` : "Belum ada pendapatan");
const list = (xs: string[]) => new Intl.ListFormat("id-ID").format(xs);

function Month({ p, a, now, role }: { p: Profit; a: Asked; now: string; role: string }) {
  const t = monthTable(p, a.month);
  const at = (id: string) => t.lines.find((l) => l.id === id)!.values.at(-1)!;
  const last = t.before.length > 0 ? at("profit") - profitOf(t.before) : null;
  const unnamed = (["salary", "rent"] as const).filter((k) => !p.meanings.includes(k) && t.gaps.some((g) => g.kinds.includes(k)));
  const may = role !== "auditor";
  return (
    <>
      <KpiRow items={[
        { label: "Pendapatan", value: rupiah(at("income")), basis: "Yang sudah dikerjakan atau diserahkan" },
        { label: "Sisa setelah bahan dan komisi", value: rupiah(at("margin")), basis: percent(at("margin"), at("income")) },
        { label: "Laba", value: rupiah(at("profit")), basis: percent(at("profit"), at("income")), delta: last === null || a.month === now ? undefined : { direction: last > 0 ? "naik" : last < 0 ? "turun" : "tetap", text: `${rupiah(Math.abs(last))} dari bulan sebelumnya` } },
      ]} />
      {t.gaps.length > 0 && (
        <Notice tone="note"><p className="m-0 max-w-[80ch]">
          <strong className="font-semibold">{`${list(t.gaps.map((g) => `${list(g.kinds.map((k) => KIND[k]))} ${g.branch.label}`))} belum dicatat, jadi labanya tampak lebih besar.`}</strong>{" "}
          {unnamed.length > 0
            ? <>{`Belum ada kategori biaya yang ditandai ${list(unnamed.map((k) => KIND[k]))}. `}{may ? <>Tandai di <Link className={link} href="/keuangan/biaya">Biaya › Kategori Biaya</Link>.</> : "Owner atau Keuangan menandainya di Kategori Biaya."}</>
            : may ? <>Catat di <Link className={link} href="/keuangan/biaya">Biaya</Link>, atau tandai kategorinya di sana bila sudah dicatat.</> : "Owner atau Keuangan mencatatnya di Biaya."}
        </p></Notice>
      )}
      {t.unmarked.length > 0 && (
        <div role="note" className="rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm [overflow-wrap:anywhere]"><p className="m-0 max-w-[80ch]">
          {t.unmarked.map((u) => `Biaya “${u.name}” sudah dihitung, tapi kategorinya belum ditandai sebagai ${KIND[u.kind]}. `).join("")}
          {may ? <>Tandai di <Link className={link} href="/keuangan/biaya">Biaya › Kategori Biaya</Link>.</> : "Owner atau Keuangan menandainya di Kategori Biaya."}
        </p></div>
      )}
      <ProfitTable caption={`Laba per cabang ${monthName(a.month)}`} lines={t.lines} show={rupiah}
        columns={t.columns.map((c) => ({ id: c.id, label: c.label, total: c.id === "semua", href: p.branches.some((b) => b.id === c.id) ? address({ month: a.month, year: true, branch: c.id }) : undefined, gaps: t.gaps.find((g) => g.branch.id === c.id)?.kinds }))} />
    </>
  );
}

function Year({ p, a, now }: { p: Profit; a: Asked; now: string }) {
  const t = yearTable(p, a.branch);
  const open = (m: string) => (m === now ? "berjalan" : p.closed.includes(m) ? undefined : "belum ditutup");
  return (
    <>
      <ProfitTable tight caption={`Laba dua belas bulan ${a.branch ? p.branches.find((b) => b.id === a.branch)!.name : "seluruh klinik"}, dalam ribuan rupiah`} lines={t.lines} show={thousands}
        columns={t.columns.map((c) => ({ id: c.id, label: short(c.id), note: c.rows.length > 0 ? open(c.id) : undefined, href: address({ month: c.id }), gaps: missing(c.rows) }))} />
      {t.paidHere !== 0 && <p className="m-0 text-sm text-muted-foreground">{`Cabang ini juga membayar ${rupiah(t.paidHere)} biaya untuk seluruh klinik. Biaya itu tidak dihitung di sini.`}</p>}
    </>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Q> }) {
  await connection(); // the time below is the time of the request
  const q = await searchParams;
  const a = asked(q), now = asked({}).month;
  const d = await loadProfit(a);
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "not-found") notFound();
  if (d.kind === "forbidden") return <ListPage as="section" title={TITLE} back={BACK} state={{ kind: "permission", object: "laba per cabang", page: PATH, roles: [...READERS], role: d.role }} />;
  const { p } = d;
  const none = a.year ? yearTable(p, a.branch).empty : !p.rows.some((r) => r.month === a.month);
  const status = a.year ? "Dalam ribuan rupiah" : a.month === now ? "Bulan berjalan, angka masih berubah" : p.closed.includes(a.month) ? "Buku sudah ditutup" : "Buku belum ditutup, angka masih bisa berubah";
  return (
    <ListPage as="section" title={TITLE} back={BACK} subtitle="Pendapatan, biaya dan sisa setiap cabang menurut Buku Besar."
      tabsLabel="Tampilan" tabs={[{ label: "Satu Bulan", href: address({ month: a.month }), active: !a.year }, { label: "12 Bulan", href: address({ month: a.month, year: true, branch: a.branch }), active: a.year }]}
      secondary={none ? [] : [{ label: "Unduh", href: address(a, `${PATH}/unduh`), icon: <Download aria-hidden="true" />, download: true }]}
      toolbar={
        <div data-slot="toolbar" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <DateSteps prev={address({ ...a, month: addMonths(a.month, a.year ? -12 : -1) })} next={a.month === now ? undefined : address({ ...a, month: [addMonths(a.month, a.year ? 12 : 1), now].sort()[0] })} today={a.month === now ? undefined : address({ ...a, month: now })} pick={{ by: "month", at: a.month, max: now, href: address({ ...a, month: "TANGGAL" }) }}>{a.year ? `${monthName(p.from)} sampai ${monthName(p.to)}` : monthName(a.month)}</DateSteps>
          {a.year && <BranchSelect all ctx={{ b: "" }} branches={p.branches} active={a.branch ?? ""} path={PATH} keep={{ bulan: a.month, tampil: "tahun" }} />}
          <p className="m-0 text-xs text-muted-foreground">{status}</p>
        </div>
      }
      state={none ? { kind: "empty", message: a.year ? "Belum ada catatan Buku Besar pada dua belas bulan ini." : `Belum ada catatan Buku Besar pada ${monthName(a.month)}.` } : { kind: "rows" }}>
      {q.ekspor === "batas" && <FormNotice answer={{ error: LIMIT_REACHED }} />}
      {a.year ? <Year p={p} a={a} now={now} /> : <Month p={p} a={a} now={now} role={d.role} />}
      <p className="m-0 max-w-[80ch] text-xs leading-relaxed text-muted-foreground">Uang muka dan paket yang belum dipakai belum menjadi pendapatan. Pindah barang antarcabang bukan pendapatan dan bukan biaya. Biaya untuk seluruh klinik tidak dibagi ke cabang.</p>
    </ListPage>
  );
}

export default function LabaCabangPage({ searchParams }: { searchParams: Promise<Q> }) {
  return <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4"><Suspense fallback={<ListPage as="section" title={TITLE} back={BACK} state={{ kind: "loading" }} />}><Body searchParams={searchParams} /></Suspense></main>;
}
