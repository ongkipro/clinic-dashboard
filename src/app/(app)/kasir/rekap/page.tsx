// Rekap Harian (MF-3): the day of one branch, or of every branch for who sees them all, as figures and as one text to copy, share or print. Totals only: no patient is
// named here or in the text. The figures are those of the reports; what is not finished yet says so in the page and in the text.
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { BranchSelect } from "../../../../components/shell/branch-select";
import { FormSection } from "../../../../components/templates/form-page";
import { KpiRow, ListPage } from "../../../../components/templates/templates";
import { Button, buttonVariants } from "../../../../components/ui/button";
import { Disclosure } from "../../../../components/ui/disclosure";
import { FormDatePicker } from "../../../../components/ui/form-date";
import { ReadyText } from "../../../../components/ui/ready-text";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { type DayRecap, dayName, methodName, recapText, share, shiftName, shiftState, slipState, TEAM, unfinished } from "../../../../modules/cashier/shifts/recap-text";
import { localDate } from "../../../../modules/tax/policy";
import { activeZone } from "../../active-zone";
import { Main } from "../frame";
import { rp } from "../labels";
import { loadRecap } from "../tutup/data";
import { PrintSummary } from "../tutup/print";

export const metadata: Metadata = { title: "Rekap Harian" };
const TITLE = "Rekap Harian";
const PATH = "/kasir/rekap";
const LATER = "Tampil setelah shift ditutup";

function Lines({ title, rows, none }: { title: string; rows: [string, string, id?: string][]; none: string }) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <h3 className="m-0 text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{none}</p> : (
        <dl className="m-0 grid min-w-0 divide-y divide-border text-sm">
          {rows.map(([k, v, id]) => (
            <div key={id ?? k} className="flex min-w-0 flex-wrap justify-between gap-x-3 py-1.5">
              <dt className="min-w-0 [overflow-wrap:anywhere]">{k}</dt><dd className="m-0 ml-auto tabular-nums [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

// Of several branches each shows its four figures and what is not finished; the lines and the text are one press away. The paper has them all (tutup/print.tsx).
function Branch({ r, many, mixed }: { r: DayRecap; many: boolean; mixed: boolean }) {
  const left = unfinished(r);
  const n = (x: number) => new Intl.NumberFormat("id-ID").format(Number(x));
  const rest = (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-5 @t4/page:grid-cols-[minmax(0,1fr)_24em]">
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-5 @t3/page:grid-cols-2">
      <Lines title="Uang masuk per cara bayar" none="Belum ada pembayaran." rows={[
        ...r.money.map((m): [string, string] => [`${methodName(m.method)} (${m.n})`, m.amount === null ? LATER : rp(m.amount)]),
        ...(r.refunds ? [["Dikembalikan ke pasien", `−${rp(r.refunds)}`] as [string, string]] : []),
        ...(r.top_ups ? [["Termasuk isi Saldo", rp(r.top_ups)] as [string, string]] : []), ...(r.deposits_in ? [["Termasuk DP janji", rp(r.deposits_in)] as [string, string]] : []),
      ]} />
      {(r.machines ?? []).length > 0 && <Lines title="Mesin EDC dan QRIS" none="" rows={r.machines!.map((m) => [m.name, `${rp(m.amount)}${slipState(m) ? ` · ${slipState(m)}` : ""}`])} />}
      <Lines title="Tindakan" none="Belum ada tindakan selesai." rows={r.treatments.map((t) => [t.name, n(t.n)])} />
      <Lines title="Produk diserahkan" none="Belum ada produk diserahkan." rows={[...r.products.map((t): [string, string] => [t.name, n(t.n)]), ...(r.medicines_handed ? [["Obat", `${r.medicines_handed} item`] as [string, string]] : [])]} />
      <Lines title="Tindakan per orang" none="Belum ada tindakan selesai." rows={TEAM.flatMap(([k, label]) => r.staff.filter((s) => s.role === k).map((s): [string, string] => [`${s.name.replace(/\s*\([^)]*\)\s*$/, "")} (${label})`, n(s.n)]))} />
      <Lines title="Lainnya" none="" rows={[
        ["Tidak datang", n(r.no_show)], ["Batal kurang dari 24 jam", n(r.late_cancel)], ["Tagihan terbuka", r.open_bills.n === 0 ? "Tidak ada" : `${r.open_bills.n} (${rp(r.open_bills.total)})`],
        ...(r.balance_used ? [["Saldo dipakai", rp(r.balance_used)] as [string, string]] : []), ...(r.deposits_used ? [["DP dipakai", rp(r.deposits_used)] as [string, string]] : []),
        ...(r.target ? [["Target bulan ini", `${share(r.target)}% dari ${rp(r.target.amount)}`] as [string, string]] : []),
      ]} />
      <Lines title="Laci kasir" none="Belum ada shift hari itu." rows={r.shifts.map((s) => [shiftName(s, r), shiftState(s), s.id])} />
    </div>
    <div className="min-w-0 print:hidden" data-print-hide>
      <ReadyText name={many ? `Teks ${r.branch.name}` : "Teks untuk dikirim"} note="Hanya jumlah, tanpa nama pasien. Kirim ke grup atau ke Owner." text={recapText(r)} share />
    </div>
    </div>
  );
  return (
    <FormSection id={`rekap-${r.branch.id}`} title={mixed ? `${r.branch.name} · ${dayName(r.day)}` : many ? r.branch.name : dayName(r.day)} description={many ? undefined : r.branch.name} stacked>
      {left.length > 0 && <p role="status" className="m-0 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm [overflow-wrap:anywhere]">{`${r.today ? "Hari ini" : "Hari itu"} belum selesai: ${left.join(", ")}. Angkanya masih bisa berubah.`}</p>}
      <KpiRow items={[
        { label: "Uang masuk", value: r.received === null ? "Belum tampil" : rp(r.received), basis: r.received === null ? LATER : r.refunds ? `Sudah dikurangi ${rp(r.refunds)} yang dikembalikan` : "Semua cara bayar kecuali Saldo" },
        { label: "Penjualan", value: r.sales === null ? "Belum tampil" : rp(r.sales), basis: r.sales === null ? LATER : "Setelah diskon, tanpa PPN" },
        { label: "Kunjungan", value: n(r.patients.new + r.patients.returning), basis: `${r.patients.new} pasien baru, ${r.patients.returning} pasien lama` },
        { label: "Tindakan selesai", value: n(r.treatments_done), basis: r.delivered === null ? "Nilainya tampil setelah shift ditutup" : `Tindakan, konsultasi, dan produk diserahkan senilai ${rp(r.delivered)}, tanpa PPN` },
      ]} />
      {many ? <div data-print-open="" className="min-w-0"><Disclosure summary="Rincian dan teks untuk dikirim"><div className="min-w-0 pt-2">{rest}</div></Disclosure></div> : rest}
    </FormSection>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const d = await loadRecap({ branch: s("cabang"), day: s("hari") });
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object="Rekap Harian" page={PATH} role={d.role} />;
  if (d.kind === "no-branch") return <ListPage as="section" title={TITLE} state={{ kind: "empty", message: "Pilih cabang dulu untuk membuka halaman ini.", action: "Ganti Cabang", actionHref: "/saya/cabang" }} />;
  if (d.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Hari ini tidak bisa dibuka. Pilih hari lain, paling lama 7 hari ke belakang untuk kasir.", clearHref: PATH }} />;
  // A specific date has to be available at every branch. Without a filter each branch reports its own local day.
  const today = d.recaps.map((r) => localDate(new Date(), r.timezone)).sort()[0] ?? localDate(new Date(), await activeZone());
  const mixed = d.recaps.some((r) => r.day !== d.recaps[0].day);
  const day = mixed ? today : d.recaps[0]?.day ?? today;
  const to = (hari: string) => `${PATH}?${new URLSearchParams({ ...(d.branch ? { cabang: d.branch } : {}), hari })}`;
  const before = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return (
    <ListPage as="section" title={TITLE} subtitle="Satu hari dalam satu teks, siap dikirim ke Owner. Angkanya sama dengan laporan." state={{ kind: "rows" }} actionSlot={<PrintSummary label="Cetak Rekap" />}
      toolbar={
        <div className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
          <form key={day} method="get" action={PATH} aria-label="Pilih hari" className="flex min-w-0 flex-wrap items-center gap-2">
            {d.branch && <input type="hidden" name="cabang" value={d.branch} />}
            <label className="w-48 max-w-full"><span className="sr-only">Hari</span><FormDatePicker name="hari" defaultValue={day} max={today} /></label>
            <Button type="submit" variant="outline" size="sm">Terapkan</Button>
          </form>
          <Link href={to(before)} className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Sehari sebelumnya</Link>
          {d.branches && <BranchSelect ctx={d.ctx} branches={d.branches} active={d.branch ?? ""} path={PATH} keep={{ hari: s("hari") }} all />}
        </div>
      }>
      {!mixed && d.recaps.length > 1 && <h2 className="m-0 text-base font-semibold">{dayName(day)}</h2>}
      {d.recaps.map((r) => <Branch key={r.branch.id} r={r} many={d.recaps.length > 1} mixed={mixed} />)}
    </ListPage>
  );
}

export default function RekapPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Main><Suspense fallback={<LoadingList rows={5} />}><Body {...props} /></Suspense></Main>;
}
