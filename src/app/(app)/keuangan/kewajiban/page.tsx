// Piutang & Kewajiban Layanan (UX-22 ▸ Kewajiban, 17:187, 19:179, PR-25; T-104): accounting step 1 roll-forwards of every sub-ledger for a
// period in one aligned list (opening, change, closing, check; a row opens to its movements), the K5 prepaid liabilities first, then
// receivable aging and the PPN section (cutover, PPN masukan / setoran recorded by finance). Catat Setoran QRIS/EDC stands in the header
// (finance; HYG-AUDIT-37), Ekspor in a sheet (CSV per ledger and transaction set; no journal, A-14).
// Readers: owner, finance, auditor (read only: no export, no form).
import type { Metadata } from "next";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import type { Role } from "../../../../auth/policy";
import { type AppliedFilter, FILTER_FORM, FilterFields } from "../../../../components/templates/list-toolbar";
import { TablePart } from "../../../../components/templates/table-part";
import { ListPage } from "../../../../components/templates/templates";
import { FormNotice } from "../../../../components/ui/form-notice";
import { StatusBadge } from "../../../../components/ui/status-badge";
import { type AnyLedger, type Check, type Ledger, LEDGERS, type Rollforward } from "../../../../modules/accounting/subledgers/subledgers";
import { READERS, filters, type Filters, loadKewajiban, today } from "./data";
import type { BalanceAge } from "../../../../modules/balance/age";
import { ExportLinks } from "../export-links";
import { Figures } from "../figures";
import { masa } from "../pajak/labels";
import { ExportSheet, SettlementForm, VatFactForm } from "./forms";
import { CHECK, day, DIM, EXPORT_REFUSAL, instant, LEDGER, rp, termLabel } from "./labels";
import { FormDateRangePicker } from "../../../../components/ui/form-date-range";
import { PeriodNotice } from "../../../../components/ui/period-notice";
import { BranchSelect } from "../../../../components/shell/branch-select";

export const metadata: Metadata = { title: "Piutang & Kewajiban Layanan" };
const TITLE = "Piutang & Kewajiban Layanan";
const SUBTITLE = "Uang yang belum diterima, layanan yang belum diberikan, dan utang klinik.";
const muted = "m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]";
const panel = "grid min-w-0 content-start gap-3 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm min-[700px]:p-6";
const nothing = "m-0 rounded-[var(--radius-group)] border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground";
const PREPAID: Ledger[] = ["paid_not_delivered", "package_liability", "patient_balance", "booking_dp"];
const GROUPS: { label: string; ledgers: AnyLedger[] }[] = [
  { label: "Kewajiban ke pasien", ledgers: PREPAID },
  { label: "Piutang dan komisi", ledgers: ["receivables", "commission_payable", "staff_receivable"] },
  { label: "Pajak", ledgers: ["vat"] },
  { label: "Kas, bank dan pencairan", ledgers: ["cash_bank", "gateway_clearing", "inter_branch"] },
];

const qs = (f: Filters, extra: Record<string, string> = {}) => {
  const p = new URLSearchParams({ dari: f.from, sampai: f.to, ...extra });
  if (f.branch) p.set("cabang", f.branch);
  return p.toString();
};

// Staff debt is compared only for the whole clinic group and up to today; the reader leaves its check out of every other view (0269).
const checkOf = (l: AnyLedger, d: Rollforward): Check => d.checks[l] ?? { level: "object", ran: false, reason: d.branch_id ? "branch_view" : "historical" };
function verdict(l: AnyLedger, d: Rollforward): { tone: "success" | "danger" | "neutral" | "warning"; text: string } {
  const c = checkOf(l, d);
  const r = d.ledgers[l]!;
  if (!r.closing_complete || !r.opening_complete) return { tone: "warning", text: "Riwayat belum lengkap" };
  if (l === "inter_branch") {
    if (d.branch_id) return { tone: "neutral", text: "Tanpa saldo pembanding" };
    return r.closing === 0 ? { tone: "success", text: "Seimbang antarcabang" } : { tone: "danger", text: `Tidak seimbang ${rp(r.closing)}` };
  }
  if (l === "cash_bank" || l === "gateway_clearing") {
    const x = d.checks.receipts;
    if (x && (x.mismatches > 0 || x.ledger_mismatch)) return { tone: "danger", text: "Penerimaan tidak cocok dengan alokasi" };
    return { tone: "neutral", text: "Tanpa saldo pembanding" };
  }
  if (c.level === "identity") return { tone: "neutral", text: "Tanpa saldo pembanding" };
  const bad = (c.mismatches ?? 0) + (c.carry_forward_mismatches ?? 0) + (c.stored_mismatches ?? 0);
  if (bad > 0) return { tone: "danger", text: `Tidak cocok (${bad} data)` };
  // a comparator that did not run (a branch view, a report ending before today) or skipped objects never shows as a match (Sol r2 #3)
  if (c.ran === false) return { tone: "neutral", text: c.reason === "branch_view" ? "Belum dicocokkan (tampilan cabang)" : "Belum dicocokkan (tanggal lampau)" };
  if ((c.incomplete ?? 0) > 0) return { tone: "warning", text: `Sebagian dicocokkan (${c.incomplete} paket belum lengkap)` };
  if (c.expected !== undefined && c.expected !== r.closing) return { tone: "danger", text: `Tidak cocok (selisih ${rp(r.closing - c.expected)})` };
  return { tone: "success", text: "Cocok" };
}

const UNAVAILABLE = "Tidak dapat dihitung";
// One ledger as a row of the aligned list: name, opening, change, closing and check; it opens to its movements. A <details>, so the
// figures of a row and what they are made of stay together, and one id serves the links that arrive from Ringkasan Keuangan (#<ledger>
// and #h-<ledger>). Under 784 px (a tablet) it is a list: name, closing and check only; the opening stands in the opened part.
// The three amounts keep room for Rp1.234.567.890 (rem, so the smaller heads and the rows share one grid).
const COLS = "@min-[56em]:grid-cols-[minmax(0,1.2fr)_repeat(3,minmax(7.25rem,0.75fr))_minmax(0,1.3fr)]";
const Fact = ({ k, strong, children }: { k: string; strong?: boolean; children: React.ReactNode }) => (
  <div className={cn("flex min-w-0 flex-wrap items-baseline justify-between gap-x-3", strong && "border-t border-border pt-2 font-semibold")}>
    <dt className="min-w-0 [overflow-wrap:anywhere]">{k}</dt><dd className="m-0 ml-auto tabular-nums">{children}</dd>
  </div>
);
function LedgerRow({ l, d }: { l: AnyLedger; d: Rollforward }) {
  const r = d.ledgers[l]!;
  const v = verdict(l, d);
  const terms = Object.entries(r.terms).filter(([, a]) => a !== 0);
  const dims = Object.entries(r.by_dim).filter(([, a]) => a !== 0);
  const dimLabel = (k: string) => (l === "commission_payable" || l === "staff_receivable" ? d.staff[k] ?? "Staf" : DIM[k] ?? k);
  const opening = r.opening_complete ? rp(r.opening) : UNAVAILABLE;
  const closing = r.closing_complete ? rp(r.closing) : UNAVAILABLE;
  const wide = "hidden text-right tabular-nums @min-[56em]:block";
  return (
    <li className="min-w-0">
      <details id={l} className="group min-w-0 scroll-mt-20">
        <summary className={cn("flex min-h-13 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm hover:bg-accent @min-[56em]:grid [&::-webkit-details-marker]:hidden", COLS)}>
          <span id={`h-${l}`} className="flex min-w-0 flex-[1_1_9rem] scroll-mt-20 items-center gap-1.5 font-medium text-foreground">
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-[var(--dur-press)] group-open:rotate-90 motion-reduce:transition-none" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{LEDGER[l]}</span>
          </span>
          <span className={wide}><span className="sr-only">Saldo awal </span>{opening}</span>
          <span className={wide}><span className="sr-only">Perubahan </span>{r.opening_complete && r.closing_complete ? rp(r.closing - r.opening) : UNAVAILABLE}</span>
          <span className="ml-auto text-right font-medium tabular-nums"><span className="sr-only">Saldo akhir </span>{closing}</span>
          <span className="min-w-0 basis-full pl-[22px] @min-[56em]:pl-2"><StatusBadge tone={v.tone}>{v.text}</StatusBadge></span>
        </summary>
        <div className="grid min-w-0 gap-x-8 gap-y-3 border-t border-border bg-muted/30 px-4 py-3 pl-[38px] text-sm @min-[56em]:grid-cols-2">
          <dl className="m-0 grid min-w-0 content-start gap-1">
            <Fact k="Saldo awal">{opening}</Fact>
            {terms.map(([t, a]) => <Fact key={t} k={termLabel(t, l)}>{rp(a)}</Fact>)}
            {terms.length === 0 && <div className="contents"><dt className="text-muted-foreground">Tidak ada gerakan pada periode ini.</dt><dd className="sr-only">Rp0</dd></div>}
            <Fact k="Saldo akhir" strong>{closing}</Fact>
            {r.known_before_cutover !== null && <Fact k="Total gerakan yang diketahui (bukan saldo)">{rp(r.known_before_cutover)}</Fact>}
          </dl>
          <div className="grid min-w-0 content-start gap-2">
            {dims.length > 0 && (
              <dl aria-label={`Isi saldo akhir ${LEDGER[l]}`} className="m-0 grid min-w-0 gap-1">
                {dims.map(([k, a]) => <Fact key={k} k={dimLabel(k)}>{rp(a)}</Fact>)}
              </dl>
            )}
            <p className={muted}>{`Pemeriksaan: ${CHECK[checkOf(l, d).level]}`}{l === "patient_balance" && ", per cabang asal saldo"}
              {l === "commission_payable" && ", per penerima"}{l === "staff_receivable" && ", per staf; dipotong paling banyak setengah dari komisi setiap batch"}{(l === "cash_bank" || l === "gateway_clearing") && "; uang diterima sama dengan yang sudah dan belum dialokasikan ke tagihan"}.</p>
            {l === "gateway_clearing" && <p className={muted}>Pembayaran QRIS, EDC dan lainnya yang menunggu dana cair dari penyedia. Catat setiap pencairan sebagai Setoran QRIS/EDC.</p>}
          </div>
        </div>
      </details>
    </li>
  );
}
// T10 (0352): a balance never lapses; the owner sees whose money has been waiting, to remind them.
const AGE = { y0: "Kurang dari 1 tahun", y1: "1 sampai 2 tahun", y2: "Lebih dari 2 tahun" } as const;
function BalanceAges({ a }: { a: BalanceAge }) {
  return (
    <section id="umur-saldo" aria-label="Umur saldo pasien" className={panel}>
      <h2 className="m-0 text-base font-semibold text-foreground">Umur saldo pasien</h2>
      <dl className="m-0 grid min-w-0 gap-1.5">
        {a.ages.map((x) => <Fact key={x.age} k={`${AGE[x.age]}${x.patients > 0 ? ` (${x.patients} pasien)` : ""}`}>{rp(Number(x.amount))}</Fact>)}
        <Fact k="Total" strong>{rp(Number(a.total))}</Fact>
      </dl>
      <p className={muted}>Hari ini, semua cabang. Saldo tidak hangus. Uang yang masuk lebih dulu dihitung terpakai lebih dulu.</p>
      {(a.old_patients ?? []).length > 0 && (
        <details className="min-w-0">
          <summary className="cursor-pointer py-1 font-medium text-primary">{`Pasien dengan saldo lebih dari 1 tahun (${a.old_patients!.length})`}</summary>
          <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
            {a.old_patients!.map((p) => (
              <li key={p.patient_id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 py-2">
                <span className="grid min-w-0"><Link href={`/kasir/paket-saldo/${p.patient_id}`} className="text-primary underline underline-offset-2 [overflow-wrap:anywhere]">{p.name}</Link>
                  <span className="text-xs text-muted-foreground">{`${p.mrn} · sejak ${day(new Date(p.since).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }))}`}</span></span>
                <span className="tabular-nums">{rp(Number(p.amount))}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
function Ledgers({ d }: { d: Rollforward }) {
  return (
    <div data-rows="" className="@container min-w-0">
      <div className="min-w-0">
        {/* the heads name the columns for the eye; each figure carries its own name for a screen reader */}
        <div aria-hidden="true" className={cn("hidden gap-x-3 border-b border-border px-4 py-2.5 text-sm font-medium @min-[56em]:grid", COLS)}>
          <span>Saldo</span><span className="text-right">Saldo awal</span><span className="text-right">Perubahan</span><span className="text-right">Saldo akhir</span><span className="pl-2">Pemeriksaan</span>
        </div>
        {GROUPS.map((g) => {
          const ledgers = g.ledgers.filter((l) => d.ledgers[l] && (l !== "vat" || d.vat.pkp_ever));
          return ledgers.length > 0 && (
            <section key={g.label} aria-label={g.label} className="min-w-0 border-b border-border last:border-b-0">
              <h3 className="m-0 border-b border-border bg-muted/30 px-4 py-2 text-xs font-medium text-muted-foreground">{g.label}</h3>
              <ul className="m-0 grid min-w-0 list-none divide-y divide-border p-0">{ledgers.map((l) => <LedgerRow key={l} l={l} d={d} />)}</ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const sp = await searchParams;
  const f = filters(sp);
  const refusal = typeof sp.ekspor === "string" && Object.hasOwn(EXPORT_REFUSAL, sp.ekspor) ? EXPORT_REFUSAL[sp.ekspor] : undefined;
  const r = await loadKewajiban(f);
  if (r.kind === "redirect") redirect(r.to);
  if (r.kind === "forbidden") return <ListPage as="section" title={TITLE} state={{ kind: "permission", object: "kewajiban dan piutang", page: "/keuangan/kewajiban", roles: [...READERS] as Role[], role: r.role }} />;
  if (r.kind !== "ok") return <ListPage as="section" title={TITLE} state={{ kind: "filtered-empty", message: "Filter tidak dapat dipakai.", clearHref: "/keuangan/kewajiban" }} />;
  const d = r.d;
  const at = f.branch ?? (r.ctx.b || null); // the branch shown: the one picked here, else the header's
  const k5 = PREPAID.reduce((s, l) => s + d.ledgers[l].closing, 0);
  const k5Complete = PREPAID.every((l) => d.ledgers[l].closing_complete);
  const any = [...LEDGERS, "staff_receivable" as const].some((l) => { const r = d.ledgers[l]; return !!r && (r.closing !== 0 || r.opening !== 0 || Object.keys(r.terms).length > 0); });
  const t = today();
  const applied: AppliedFilter[] = [];
  if (f.from !== `${t.slice(0, 8)}01` || f.to !== t) applied.push({ label: `Periode: ${day(f.from)} – ${day(f.to)}`, clearHref: `/keuangan/kewajiban${f.branch ? `?cabang=${f.branch}` : ""}` });
  const toolbar = (
    <form method="get" action="/keuangan/kewajiban" aria-label="Filter periode" className={FILTER_FORM}>
      {f.branch && <input type="hidden" name="cabang" value={f.branch} />}
      <FilterFields applied={applied} resetHref="/keuangan/kewajiban">
        <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">Periode
          <FormDateRangePicker defaultFrom={f.from} defaultTo={f.to} max={t} />
        </label>
      </FilterFields>
      <PeriodNotice from={f.from} to={f.to} />
    </form>
  );
  return (
    <ListPage as="section" title={TITLE} subtitle={SUBTITLE} toolbar={toolbar} state={{ kind: "rows" }}
      branch={<BranchSelect all={r.ctx.b === ""} ctx={r.ctx} branches={d.branches} active={at ?? ""} path="/keuangan/kewajiban" keep={{ dari: f.from, sampai: f.to }} />}
      // Setoran QRIS/EDC (HYG-AUDIT-37): finance only (gateway_settlement_record decides; the form is not offered to owner or auditor)
      actionSlot={d.role === "finance" && <SettlementForm ctx={r.ctx} branches={d.branches} today={t} clearing={{ on: f.to, branch: at ? d.branches.find((b) => b.id === at)?.name ?? "cabang ini" : null, byMethod: d.ledgers.gateway_clearing.by_dim }} machines={r.machines} />}>
      {refusal && <FormNotice answer={{ error: refusal }} />}
      <Figures items={[
        { id: "k5", label: "Kewajiban prabayar", value: k5Complete ? rp(k5) : UNAVAILABLE, note: k5Complete ? `Per ${day(f.to)} · layanan, paket, saldo, DP` : "Riwayat sebelum PPN dicatat di sini belum lengkap" },
        { id: "k4", label: "Piutang pasien", value: rp(d.ledgers.receivables.closing), note: `Per ${day(f.to)}` },
        { id: "k17", label: "Komisi terutang", value: rp(d.ledgers.commission_payable.closing), note: `Per ${day(f.to)}${d.ledgers.staff_receivable?.closing ? ` · piutang staf ${rp(d.ledgers.staff_receivable.closing)}` : ""}` },
      ]} />
      {at && <p className={muted}>PPN masukan, setoran PPN dan komisi dari batch lama tidak dicatat per cabang, jadi hanya tampil pada Semua Cabang.</p>}
      {!any && <p role="status" className={nothing}>Belum ada transaksi pada periode ini.</p>}
      {d.vat.cutover_at && (["paid_not_delivered", "package_liability"] as const).some((l) => !d.ledgers[l].closing_complete || !d.ledgers[l].opening_complete) && (
        <p role="status" className={muted}>{`PPN mulai dicatat di sini pada ${instant(d.vat.cutover_at)}. Untuk sebagian transaksi sebelum itu, PPN pada kewajiban layanan dan paket tidak dapat dihitung, jadi saldonya tidak ditampilkan.`}</p>
      )}

      {/* from t5 the ages of the receivables and the tax stand beside the balances */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 @t5/page:grid-cols-[minmax(0,1fr)_30em]">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <TablePart id="rincian-saldo" title={`Rincian saldo, ${day(f.from)} – ${day(f.to)}`} description={!d.can_export && "Mode baca: auditor melihat kewajiban tanpa ekspor."}
        action={d.can_export && (
          <ExportSheet note={`Periode ${day(f.from)} – ${day(f.to)}${at ? ` · ${d.branches.find((b) => b.id === at)?.name ?? "Cabang"}` : ""}. Berisi tanggal, kode cabang, jumlah, nomor dokumen dan ID, tanpa nama atau data klinis pasien.`}>
            {/* the PPN export only for a period in which the clinic was PKP (the page says "bukan PKP" otherwise) */}
            <ExportLinks href={(k) => `/keuangan/kewajiban/ekspor?${qs({ ...f, branch: at }, { jenis: k })}`} skip={d.vat.pkp_ever ? [] : ["vat"]} />
          </ExportSheet>
        )}>
        <Ledgers d={d} />
      </TablePart>
      <p className={muted}>Utang pemasok ada di{" "}<Link href="/pembelian/utang" className="font-medium text-primary underline underline-offset-2">Utang Pemasok</Link>.</p>
      </div>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      {d.aging && (
        <section aria-label="Umur piutang" className={panel}>
          <h2 className="m-0 text-base font-semibold text-foreground">Umur piutang terbuka</h2>
          {[d.aging.d0_30, d.aging.d31_60, d.aging.d61_90, d.aging.d90].every((a) => Number(a) === 0) ? <p className={muted}>Tidak ada piutang yang belum lunas.</p> : <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3 text-sm">
            {[["0–30 hari", d.aging.d0_30], ["31–60 hari", d.aging.d31_60], ["61–90 hari", d.aging.d61_90], ["Lebih dari 90 hari", d.aging.d90]].map(([k, a]) => (
              <div key={k as string} className="grid min-w-0 gap-0.5"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="m-0 text-base font-semibold tabular-nums">{rp(a as number)}</dd></div>
            ))}
          </dl>}
        </section>
      )}

      {r.age.total > 0 && <BalanceAges a={r.age} />}

      <section aria-labelledby="pajak-ppn" className={panel}>
      <h2 id="pajak-ppn" className="m-0 text-base font-semibold text-foreground">Pajak (PPN)</h2>
      {!d.vat.pkp_ever ? <p role="status" className={muted}>Klinik bukan PKP pada periode ini.</p> : (
        <>
          {d.vat.cutover_at && !d.vat.closing_complete && (
            <p role="status" className={muted}>{`Riwayat PPN sebelum ${instant(d.vat.cutover_at)} tidak dapat dihitung. Saldo akhir tidak ditampilkan; gerakan yang tercatat tetap tampil.`}</p>
          )}
          {d.vat.cutover_at && d.vat.closing_complete && !d.vat.opening_complete && (
            <p role="status" className={muted}>{`Saldo awal PPN belum lengkap karena PPN baru dicatat di sini sejak ${instant(d.vat.cutover_at)}. Selisih sebelum itu tampil sebagai baris tersendiri.`}</p>
          )}
          <ul aria-label="Status pencatatan PPN per masa" className="m-0 grid min-w-0 list-none gap-2 p-0">
            {d.vat.periods.filter((p) => p.pkp).map((p) => (
              <li key={p.period} className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-medium">{masa(p.period)}</span>
                {p.input_recorded ? <StatusBadge tone="success">PPN masukan tercatat</StatusBadge> : <StatusBadge tone="warning">PPN masukan belum dicatat</StatusBadge>}
                {p.paid_recorded ? <StatusBadge tone="success">Setoran tercatat</StatusBadge> : <StatusBadge tone="warning">Setoran PPN belum dicatat</StatusBadge>}
              </li>
            ))}
          </ul>
          {(d.vat.input_credits.length > 0 || d.vat.payments.length > 0) && (
            <ul aria-label="Catatan PPN masukan dan setoran" className="m-0 grid min-w-0 list-none gap-1 p-0">
              {d.vat.input_credits.map((c) => <li key={c.id} className={muted}>{`PPN masukan ${masa(c.period)} · ${day(c.effective_on)} · ${rp(c.amount)} · ${c.evidence_ref}${c.reason ? ` · ${c.reason}` : ""}`}</li>)}
              {d.vat.payments.map((c) => <li key={c.id} className={muted}>{`Setoran ${masa(c.period)} · ${day(c.paid_on)} · ${rp(c.amount)} · NTPN ${c.ntpn}${c.reason ? ` · ${c.reason}` : ""}`}</li>)}
            </ul>
          )}
          {d.can_record_vat && (
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              <VatFactForm ctx={r.ctx} kind="input" period={f.to.slice(0, 7)} today={t} />
              <VatFactForm ctx={r.ctx} kind="paid" period={f.to.slice(0, 7)} today={t} />
            </div>
          )}
        </>
      )}
      </section>
      </div>
      </div>
    </ListPage>
  );
}

export default function KewajibanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<ListPage as="section" title={TITLE} subtitle={SUBTITLE} state={{ kind: "loading" }} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
