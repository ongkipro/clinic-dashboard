// Ringkasan per peran (UX-60, 19 §2.1; T-107 slice 4): the Klinis, Marketing, Apotek, Pembelian and Audit homes. Presentational and
// server-compatible: renders the dashboard_home payload it is given (counts, money, staff names, dates — no clinical text). Each widget
// links only to a page that exists on disk; a widget whose source page is not built yet has no link.
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { KpiRow, PageTitle, Row, RowList } from "../../../../components/templates/templates";
import type { ApotekHome, AuditHome, KlinisHome, MarketingHome, PembelianHome, RoleHome } from "../../../../modules/reporting/dashboards/dashboards";
import { SOURCE } from "../../lead/labels";

const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
const count = (n: number) => new Intl.NumberFormat("id-ID").format(n);
const date = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T12:00:00Z`));
const dayLong = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const muted = "m-0 rounded-[var(--radius-group)] border border-border bg-card p-4 text-sm text-muted-foreground shadow-xs";
const sub = "m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]";
const more = "inline-flex min-h-[var(--target)] items-center self-start text-sm font-semibold text-[var(--tint)]";

// "Keluhan klinis terbuka" → "keluhan klinis terbuka" inside a sentence; an acronym ("SATUSEHAT ditolak") keeps its case.
const sentence = (label: string) => (/^[A-Z0-9]{2,}\b/.test(label) ? label : label[0].toLowerCase() + label.slice(1));
// One count tile with its basis and inline drill-down link inside the card footer. H-08: each <dt>/<dd> group is a <div> that is a DIRECT
// child of the <dl> (HTML allows exactly that wrapper); the footer link sits in the same group as its own <dd>.
type Tile = { label: string; value: string; basis: string; href?: string };
function Tiles({ items }: { items: Tile[] }) {
  return (
    <dl className="m-0 grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
      {items.map((i) => (
        <div
          key={i.label}
          className="grid min-w-0 content-start gap-1 rounded-[var(--radius-group)] border border-border bg-card p-4 shadow-xs"
        >
          <dt className="text-xs font-medium text-muted-foreground">{i.label}</dt>
          <dd className="tabular m-0 text-2xl font-bold leading-8 tracking-tight text-foreground [overflow-wrap:anywhere]">
            {i.value}
          </dd>
          <dd className="m-0 text-xs text-muted-foreground">{i.basis}</dd>
          {i.href && (
            <dd className="m-0 mt-1 self-end border-t border-border/70 pt-2">
              <Link
                href={i.href}
                className="inline-flex min-h-[32px] max-md:min-h-[44px] items-center gap-1 text-xs font-semibold text-primary no-underline hover:underline"
              >
                {`Lihat ${sentence(i.label)}`}
                <ChevronRight aria-hidden="true" className="size-3.5" />
              </Link>
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2.5">
      <h2 id={id} className="m-0 text-base font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Header({ title, sub }: { title: string; sub: string }) {
  return <PageTitle title={title} subtitle={sub} />;
}

function Klinis({ d }: { d: KlinisHome }) {
  return (
    <>
      <Header title="Ringkasan Klinis" sub={dayLong(d.today)} />
      <Section id="rk-perlu" title="Perlu ditangani">
        <Tiles items={[
          { label: "Keluhan klinis terbuka", value: count(d.complaints_open), basis: "Belum selesai", href: "/keluhan" },
          { label: "Insiden terbuka", value: count(d.incidents_open), basis: "Belum ditutup", href: "/keluhan/insiden" },
          { label: "SATUSEHAT ditolak", value: count(d.satusehat_rejected), basis: "Gagal atau pengecualian", href: "/satusehat" },
        ]} />
      </Section>
      {/* D-47 interim: the reader returns the correction id and the credential's display name only (no approval_id / staff_id: a
          migration), so each row opens its filtered list — the late-correction approvals, the Kredensial segment — not a generic page */}
      <Section id="rk-koreksi" title="Koreksi menunggu">
        {d.corrections_pending.length === 0 ? <p role="status" className={muted}>Tidak ada koreksi yang menunggu.</p> : (
          <RowList label="Koreksi menunggu">
            {d.corrections_pending.map((c) => <Row key={c.id} href="/persetujuan?jenis=record_late_correction" title={c.requested_by} subtitle={`Diajukan ${date(c.requested_at)}`} />)}
          </RowList>
        )}
      </Section>
      <Section id="rk-str" title="STR/SIP hampir habis">
        {d.credentials_expiring.length === 0 ? <p role="status" className={muted}>Tidak ada STR/SIP yang habis dalam 60 hari.</p> : (
          <RowList label="STR/SIP hampir habis">
            {d.credentials_expiring.map((c) => <Row key={c.id} href="/staf?segmen=kredensial" title={c.staff} subtitle={`${c.kind.toUpperCase()} · habis ${date(c.expires_on)}`} />)}
          </RowList>
        )}
      </Section>
    </>
  );
}

const STAGE: Record<string, string> = { new: "Baru", contacted: "Dihubungi", booked: "Buat janji", arrived: "Datang", converted: "Bayar", lost: "Batal" };
function Marketing({ d }: { d: MarketingHome }) {
  const stages = Object.keys(STAGE).map((k) => ({ label: STAGE[k], value: count(d.leads_by_stage[k] ?? 0), basis: "Lead saat ini" }));
  return (
    <>
      <Header title="Ringkasan Marketing" sub={dayLong(d.today)} />
      <Section id="rm-lead" title="Lead per tahap">
        <KpiRow items={stages} />
        <Link href="/lead" className="inline-flex min-h-[var(--target)] items-center self-start font-semibold text-[var(--tint)]">Lihat lead</Link>
      </Section>
      {/* r3 (19 :40, UX-60): source (K13) and response (K14) for the stated window; empty states written, the source list links to /lead */}
      <Section id="rm-sumber" title="Sumber lead">
        <p className={sub}>{`${date(d.window.from)} – ${date(d.window.to)} · lead dibuat pada periode ini`}</p>
        {d.k13.lead === 0 ? <p role="status" className={muted}>Belum ada lead pada periode ini.</p> : (
          <ul aria-label="Sumber lead" className="m-0 grid list-none overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {Object.entries(d.k13.by_source).sort(([a], [b]) => a.localeCompare(b)).map(([src, c]) => (
              <li key={src} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center justify-between gap-x-3 border-b border-[var(--separator)] px-4 py-[11px] last:border-b-0 [border-bottom-width:0.5px]">
                <span className="font-semibold [overflow-wrap:anywhere]">{SOURCE[src] ?? src}</span>
                <span className="tabular text-[var(--label-2)]">{`${count(c.lead ?? 0)} lead · ${count(c.booked ?? 0)} buat janji · ${count(c.arrived ?? 0)} datang · ${count(c.paid ?? 0)} bayar`}</span>
              </li>
            ))}
          </ul>
        )}
        {/* F1-09: the source report (Atribusi & Sumber Rujukan, nav MK O) for the same funnel per source, branch and assignee. Its default
            period is this month to today (WIB) = this window; no explicit dates, because the home's local day can be a day ahead of WIB
            for a WITA/WIT clinic near midnight and Atribusi refuses a future end date */}
        <Link href="/laporan/atribusi" className={more}>Lihat atribusi per sumber</Link>
      </Section>
      <Section id="rm-respons" title="Respons lead">
        <p className={sub}>{`${date(d.window.from)} – ${date(d.window.to)} · lead pada jam buka cabang`}</p>
        {d.k14.leads === 0 ? <p role="status" className={muted}>Belum ada lead pada jam buka di periode ini.</p> : (
          <KpiRow items={[
            { label: "Median respons", value: d.k14.median_minutes === null ? "—" : `${d.k14.median_minutes} menit`, basis: `${count(d.k14.answered)} dari ${count(d.k14.leads)} lead dijawab` },
            { label: "Dijawab ≤ 15 menit", value: count(d.k14.within_15m), basis: `dari ${count(d.k14.leads)} lead` },
            // r4 (re-review 3dcdb005 #3): each lead is judged by the SLA in effect when it entered; the label names those thresholds,
            // never today's setting
            { label: "Dijawab sesuai SLA saat lead masuk", value: count(d.k14.within_sla),
              basis: d.k14.sla_mix.map((m) => `SLA ${m.minutes} menit: ${count(m.within)} dari ${count(m.leads)}`).join(" · ") },
          ]} />
        )}
        <Link href="/laporan/marketing" className={more}>Lihat laporan marketing</Link>
      </Section>
      <Section id="rm-promo" title="Kode promo bulan ini">
        {d.promo_this_month.length === 0 ? <p role="status" className={muted}>Belum ada kode promo terpakai bulan ini.</p> : (
          <ul aria-label="Kode promo bulan ini" className="m-0 grid list-none overflow-hidden rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {d.promo_this_month.map((p) => (
              <li key={p.code} className="flex min-h-[var(--target)] min-w-0 flex-wrap items-center justify-between gap-x-3 border-b border-[var(--separator)] px-4 py-[11px] last:border-b-0 [border-bottom-width:0.5px]">
                <span className="font-semibold [overflow-wrap:anywhere]">{p.code}</span>
                <span className="tabular text-[var(--label-2)]">{`${count(p.uses)} kali · diskon ${rp(p.discount)}`}</span>
              </li>
            ))}
          </ul>
        )}
        <Link href="/situs/promo" className={more}>Lihat kode promo</Link>
      </Section>
      <Section id="rm-pasien" title="Pasien dan survei">
        <Tiles items={[
          { label: "Pasien lama tidak datang", value: count(d.dormant_patients), basis: "Kunjungan terakhir lewat batas pasien lama, dalam 12 bulan" },
          { label: "Survei bulan ini", value: count(d.surveys_this_month.count), basis: d.surveys_this_month.average === null ? "Belum ada skor" : `Rata-rata ${d.surveys_this_month.average} · skor ≤ 2: ${count(d.surveys_this_month.low)}`, href: "/lead/survei" },
        ]} />
      </Section>
    </>
  );
}

function Apotek({ d }: { d: ApotekHome }) {
  return (
    <>
      <Header title="Ringkasan Apotek" sub={dayLong(d.today)} />
      <Section id="ra-antrean" title="Menunggu">
        <Tiles items={[
          { label: "Siapkan", value: count(d.to_prepare), basis: "Menunggu disiapkan", href: "/apotek/siapkan" },
          { label: "Serahkan", value: count(d.to_hand_over), basis: "Siap diserahkan", href: "/apotek/serahkan" },
        ]} />
      </Section>
      <Section id="ra-stok" title="Stok">
        {/* F1-03 / F1-09: /stok sends the pharmacist to Kartu Stok (an item picker); Batch & Kedaluwarsa (nav PH) lists the near-expiry,
            quarantined and recalled batches and the open vials with their use-by */}
        <Tiles items={[
          { label: "Hampir kedaluwarsa", value: count(d.near_expiry), basis: "Batch dalam batas hari peringatan kedaluwarsa", href: "/stok/batch" },
          { label: "Vial terbuka lewat batas pakai", value: count(d.vials_lapsed), basis: "Masih tercatat terbuka", href: "/stok/batch" },
          { label: "Vial habis batas dalam 24 jam", value: count(d.vials_due_24h), basis: "Batas pakai dalam 24 jam", href: "/stok/batch" },
          { label: "Karantina", value: count(d.batches_held.quarantined), basis: "Karantina atau suhu menyimpang", href: "/stok/batch" },
          { label: "Recall", value: count(d.batches_held.recalled), basis: "Batch ditarik", href: "/stok/batch" },
          { label: "Penerimaan hari ini", value: count(d.po_received_today), basis: "Barang diterima hari ini", href: "/pembelian/po" },
        ]} />
      </Section>
    </>
  );
}

function Pembelian({ d }: { d: PembelianHome }) {
  const below = Object.values(d.below_min_by_branch).reduce((a, b) => a + b, 0);
  return (
    <>
      <Header title="Ringkasan Pembelian" sub={dayLong(d.today)} />
      {/* F1-03: Master Item filtered "Di bawah minimum" (nav PH PU AP); it shows one branch at a time with its own branch switch */}
      <Tiles items={[
        { label: "Di bawah minimum", value: count(below), basis: `${count(Object.keys(d.below_min_by_branch).length)} cabang`, href: "/stok/item?tampil=rendah" },
        { label: "PO terbuka", value: count(d.po_open), basis: "Terkirim atau diterima sebagian", href: "/pembelian/po" },
        { label: "Utang jatuh tempo", value: rp(d.payables_due.outstanding), basis: `${count(d.payables_due.count)} faktur, jatuh tempo ≤ 7 hari`, href: "/pembelian/utang" },
      ]} />
    </>
  );
}

// F1-09: every Audit figure opens Audit Internal (nav AU O), whose default period is this month to today (WIB) — the same month as these
// figures; the page lists the manual discounts, voids, write-offs, cash and stock variances through the same roleHome reader. No explicit
// dates: the home's local day can be ahead of WIB near midnight (WITA/WIT), and Audit Internal refuses a future end date.
function Audit({ d }: { d: AuditHome }) {
  const href = "/audit/internal";
  return (
    <>
      <Header title="Ringkasan Audit" sub={`Bulan ini sejak ${date(d.month_from)}`} />
      <Tiles items={[
        { label: "Diskon manual", value: rp(d.manual_discounts.discount), basis: `${count(d.manual_discounts.count)} baris tagihan`, href },
        { label: "Tagihan dibatalkan", value: count(d.voids.count), basis: "Void bulan ini", href },
        { label: "Selisih kas", value: rp(d.cash_variance.absolute), basis: `${count(d.cash_variance.count)} shift berselisih`, href },
        { label: "Selisih stok", value: count(d.stock_variance.lines), basis: `${count(d.stock_variance.counts)} hitung stok`, href },
        { label: "Hapus buku", value: rp(d.write_offs.amount), basis: `${count(d.write_offs.count)} piutang`, href },
      ]} />
    </>
  );
}

export function RoleHomeView({ data }: { data: RoleHome }) {
  return (
    <div className="mx-auto grid w-full max-w-[1200px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      {data.home === "klinis" ? <Klinis d={data} /> : data.home === "marketing" ? <Marketing d={data} /> : data.home === "apotek" ? <Apotek d={data} />
        : data.home === "pembelian" ? <Pembelian d={data} /> : <Audit d={data} />}
    </div>
  );
}
