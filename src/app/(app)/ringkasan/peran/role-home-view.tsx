// Ringkasan per peran (UX-60, 19 §2.1; T-107 slice 4): the Klinis, Marketing, Apotek, Pembelian and Audit homes on the dashboard kit.
// Presentational and server-compatible: renders the dashboard_home payload it is given (counts, money, staff names, dates — no clinical
// text). The main KPI row IS the to-do list of these roles, so there is no attention strip that would repeat it. Each figure links only
// to a page that exists; one whose source page is not built has no link.
import { KpiCard, KpiGrid } from "../../../../components/dashboard/kpi-card";
import { DashboardCell, DashboardGrid, DashboardHeader, DashboardPage, fillRows, type Span } from "../../../../components/dashboard/page";
import { HomeLists } from "../../../../components/dashboard/rows-card";
import { CardNote, SectionCard } from "../../../../components/dashboard/section-card";
import { TableCard } from "../../../../components/dashboard/table-card";
import type { ApotekHome, AuditHome, KlinisHome, MarketingHome, PembelianHome, RoleHome } from "../../../../modules/reporting/dashboards/dashboards";
import { SOURCE, STAGE } from "../../lead/labels";
import { apotekLists, klinisLists, pembelianLists } from "./lists";
import { MARKETING } from "./marketing-cells";
import { CardRows, Facts, LastCard } from "./parts";
import type { ApotekWaiting, KlinisWaiting, PembelianWaiting } from "./waiting";

const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
const count = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(n);
const date = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T12:00:00Z`));
const dayLong = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const ROWS = 5; // rows of a list shown before "Tampilkan n lainnya"
// The first rows behind the figures stand under them; without any row the figures are alone.
const some = (lists: ReturnType<typeof apotekLists>) => lists.some((l) => l && l.rows.length > 0);

function Klinis({ d, w }: { d: KlinisHome; w: KlinisWaiting }) {
  // D-47 interim: the reader returns the correction id and the credential's display name only (no approval_id / staff_id: a
  // migration), so each row opens its filtered list — the late-correction approvals, the Kredensial segment — not a generic page
  const koreksi = "/persetujuan?jenis=record_late_correction";
  const kredensial = "/staf?segmen=kredensial";
  // An empty list is the 0 already in its count card, so it gets no card of its own. From t5 the figures stand beside the lists, or
  // over them when permits or devices bring lists too; one list alone under them ends where a row still reads as one line.
  const both = d.corrections_pending.length > 0 && d.credentials_expiring.length > 0;
  const more = klinisLists(w);
  const over = some(more);
  const list: { span: Span } = { span: both ? { t2: 6, t3: 6, t5: over ? 6 : 4 } : { t3: 12, t5: 6 } };
  const none = d.corrections_pending.length + d.credentials_expiring.length === 0 && !over;
  const end = both ? undefined : "@max-t5/page:max-w-[52em]";
  const cells = fillRows([
    { key: "angka", span: { t3: 12, t5: over ? 12 : both ? 4 : 6 } as Span, figures: true, body: (
      <KpiGrid label="Perlu ditangani" cols={w.permits && w.devices ? 4 : 5} alone={none}>
        <KpiCard id="keluhan" label="Keluhan klinis terbuka" value={count(d.complaints_open)} basis="Belum selesai" href="/keluhan" />
        {/* No late correction comes any more (0169), so the card counts everything this person decides in Persetujuan. */}
        {w.approvals ? <KpiCard id="setuju" label="Persetujuan menunggu" value={count(w.approvals.length + d.corrections_pending.length)} basis="Menunggu keputusan Anda" href="/persetujuan" />
          : <KpiCard id="koreksi" label="Koreksi menunggu" value={count(d.corrections_pending.length)} basis="Menunggu persetujuan" href={koreksi} />}
        <KpiCard id="kredensial" label="STR/SIP hampir habis" value={count(d.credentials_expiring.length)} basis="Habis dalam 60 hari" href={kredensial} />
        <KpiCard id="satusehat" label="SATUSEHAT ditolak" value={count(d.satusehat_rejected)} basis="Gagal atau pengecualian" href="/satusehat" />
        {w.permits && <KpiCard id="tanpa-izin" label="Staf tanpa izin lengkap" value={count(w.permits.n)} basis="STR atau SIP belum berlaku" href={w.permits.href} />}
        {w.devices && <KpiCard id="alat" label="Jadwal alat terlewat" value={count(w.devices.n)} basis="Kalibrasi atau perawatan" href={w.devices.href} />}
        <LastCard of={w.permits && w.devices ? "rest" : 5}><KpiCard id="insiden" label="Insiden terbuka" value={count(d.incidents_open)} basis="Belum ditutup" href="/keluhan/insiden" /></LastCard>
      </KpiGrid>
    ) },
    { key: "koreksi", ...list, body: d.corrections_pending.length > 0 && (
      <SectionCard id="rk-koreksi" title="Koreksi menunggu" className={end}>
        <CardRows label="Koreksi menunggu" limit={ROWS}
          rows={d.corrections_pending.map((c) => ({ key: c.id, href: koreksi, person: true, title: c.requested_by, subtitle: `Diajukan ${date(c.requested_at)}` }))} />
      </SectionCard>
    ) },
    { key: "str", ...list, body: d.credentials_expiring.length > 0 && (
      <SectionCard id="rk-str" title="STR/SIP hampir habis" className={end}>
        <CardRows label="STR/SIP hampir habis" limit={ROWS}
          rows={d.credentials_expiring.map((c) => ({ key: c.id, href: kredensial, person: true, title: c.staff, subtitle: `${c.kind.toUpperCase()} · habis ${date(c.expires_on)}` }))} />
      </SectionCard>
    ) },
  ].filter((c) => c.body));
  return (
    <>
      <DashboardHeader title="Ringkasan Klinis" scope={dayLong(d.today)} />
      <DashboardGrid>{cells.map(({ key, body, ...cell }) => <DashboardCell key={key} {...cell}>{body}</DashboardCell>)}</DashboardGrid>
      <HomeLists lists={more} />
    </>
  );
}

const STAGES = ["new", "contacted", "booked", "arrived", "converted", "lost"] as const; // named as on the Lead page
const FUNNEL = [["lead", "Lead"], ["booked", STAGE.booked[0]], ["arrived", "Datang"], ["paid", "Bayar"]] as const;
function Marketing({ d }: { d: MarketingHome }) {
  const window = `${date(d.window.from)} – ${date(d.window.to)}`;
  const funnel = (c: { lead?: number; booked?: number; arrived?: number; paid?: number }) => Object.fromEntries(FUNNEL.map(([k]) => [k, count(c[k] ?? 0)]));
  const s = d.surveys_this_month;
  return (
    <>
      <DashboardHeader title="Ringkasan Marketing" scope={`Lead per tahap saat ini · ${dayLong(d.today)}`} primary={{ label: "Lihat lead", href: "/lead" }} />
      <KpiGrid label="Lead per tahap" cols={6}>
        {STAGES.map((k) => <KpiCard key={k} id={`tahap-${k}`} label={STAGE[k][0]} value={count(d.leads_by_stage[k] ?? 0)} />)}
      </KpiGrid>
      <DashboardGrid>
        <DashboardCell {...MARKETING.sources}>
          {/* F1-09: the source report (Atribusi & Sumber Rujukan, nav MK O) for the same funnel per source, branch and assignee. Its default
              period is this month to today (WIB) = this window; no explicit dates, because the home's local day can be a day ahead of WIB
              for a WITA/WIT clinic near midnight and Atribusi refuses a future end date */}
          <TableCard id="rm-sumber" title="Sumber lead" description={`${window} · lead dibuat pada periode ini`} link={{ label: "Lihat atribusi", href: "/laporan/atribusi" }}
            caption="Sumber lead" from="22em" dense empty="Belum ada lead pada periode ini."
            columns={[{ id: "src", label: "Sumber" }, ...FUNNEL.map(([id, label]) => ({ id, label, numeric: true }))]}
            rows={d.k13.lead === 0 ? [] : [
              { key: "semua", cells: { src: "Semua sumber", ...funnel(d.k13) } },
              ...Object.entries(d.k13.by_source).sort(([a], [b]) => a.localeCompare(b)).map(([src, c]) => ({ key: src, cells: { src: SOURCE[src] ?? src, ...funnel(c) } })),
            ]} />
        </DashboardCell>
        <DashboardCell {...MARKETING.side}>
          <SectionCard id="rm-respons" title="Respons lead" description={`${window} · lead pada jam buka cabang`} link={{ label: "Lihat laporan", href: "/laporan/marketing" }}>
            {d.k14.leads === 0 ? <CardNote>Belum ada lead pada jam buka di periode ini.</CardNote> : (
              <Facts items={[
                { label: "Median respons", value: d.k14.median_minutes === null ? "Belum ada jawaban" : `${count(d.k14.median_minutes)} menit`, note: `${count(d.k14.answered)} dari ${count(d.k14.leads)} lead dijawab` },
                { label: "Dijawab ≤ 15 menit", value: count(d.k14.within_15m), note: `dari ${count(d.k14.leads)} lead` },
                // r4 (re-review 3dcdb005 #3): each lead is judged by the SLA in effect when it entered; the label names those thresholds,
                // never today's setting
                { label: "Dijawab sesuai SLA saat lead masuk", value: count(d.k14.within_sla),
                  note: d.k14.sla_mix.map((m) => `SLA ${m.minutes} menit: ${count(m.within)} dari ${count(m.leads)}`).join(" · ") },
              ]} />
            )}
          </SectionCard>
          <TableCard id="rm-promo" title="Kode promo bulan ini" link={{ label: "Lihat kode promo", href: "/situs/promo" }}
            caption="Kode promo bulan ini" from="22em" empty="Belum ada kode promo terpakai bulan ini."
            columns={[{ id: "code", label: "Kode" }, { id: "uses", label: "Dipakai", numeric: true }, { id: "discount", label: "Diskon", numeric: true }]}
            rows={d.promo_this_month.map((p) => ({ key: p.code, cells: { code: p.code, uses: `${count(p.uses)} kali`, discount: rp(p.discount) } }))} />
        </DashboardCell>
        <DashboardCell {...MARKETING.figures}>
          {/* in the narrow last column of a wide page one above the other */}
          <div className="grid min-w-0 @t5/page:[&>div]:grid-cols-1">
            <KpiGrid label="Pasien dan survei" cols={2}>
              <KpiCard id="lama" label="Pasien lama tidak datang" value={count(d.dormant_patients)} note="Kunjungan terakhir lewat batas pasien lama, dalam 12 bulan" />
              <KpiCard id="survei" label="Survei bulan ini" value={count(s.count)} note={s.average === null ? "Belum ada skor" : `Rata-rata ${count(s.average)} · skor ≤ 2: ${count(s.low)}`} href="/lead/survei" />
            </KpiGrid>
          </div>
        </DashboardCell>
      </DashboardGrid>
    </>
  );
}

// F1-03 / F1-09: /stok sends the pharmacist to Kartu Stok (an item picker); Batch & Kedaluwarsa (nav PH) lists the near-expiry,
// quarantined and recalled batches and the open vials with their use-by.
function Apotek({ d, w }: { d: ApotekHome; w: ApotekWaiting }) {
  const lists = apotekLists(w);
  const karantina = <KpiCard id="karantina" label="Karantina" value={count(d.batches_held.quarantined)} basis="Karantina atau suhu menyimpang" href="/stok/batch" />;
  return (
    <>
      <DashboardHeader title="Ringkasan Apotek" scope={dayLong(d.today)} />
      <KpiGrid label="Perlu ditangani" cols={w.incoming && w.counts ? 11 : 3} alone={!some(lists)}>
        <KpiCard id="siapkan" label="Siapkan" value={count(w.toPrepare ?? d.to_prepare)} basis="Pasien dan permintaan bahan yang menunggu" href="/apotek/siapkan" />
        <KpiCard id="serahkan" label="Serahkan" value={count(d.to_hand_over)} basis="Siap diserahkan" href="/apotek/serahkan" />
        <KpiCard id="pengembalian" label="Pengembalian bahan" value={d.returns_waiting === undefined ? undefined : count(d.returns_waiting)} unavailable="Angka ini belum dapat dibaca" basis="Menunggu diterima atau dibuang" href="/apotek/pengembalian" />
        <KpiCard id="kedaluwarsa" label="Hampir kedaluwarsa" value={count(d.near_expiry)} basis="Batch dalam batas hari peringatan" href="/stok/batch" />
        <KpiCard id="vial-lewat" label="Vial lewat batas pakai" value={count(d.vials_lapsed)} basis="Masih tercatat terbuka" href="/stok/batch" />
        <KpiCard id="vial-24" label="Vial mendekati batas" value={count(d.vials_due_24h)} basis="Batas pakai dalam 24 jam" href="/stok/batch" />
        <KpiCard id="penerimaan" label="Penerimaan hari ini" value={count(d.po_received_today)} basis="Barang diterima hari ini" href="/pembelian/penerimaan" />
        <KpiCard id="recall" label="Recall" value={count(d.batches_held.recalled)} basis="Batch ditarik" href="/stok/batch" />
        {w.incoming && <KpiCard id="transfer" label="Transfer masuk" value={count(w.incoming.n)} basis="Dalam perjalanan ke cabang ini" href={w.incoming.href} />}
        {w.counts && <KpiCard id="hitungan" label="Hitungan jatuh tempo" value={count(w.counts.n)} basis="Item yang perlu dihitung" href={w.counts.href} />}
        {w.cold && <KpiCard id="suhu" label="Suhu belum dicatat" value={count(w.cold.missing)} basis="Tempat simpan, hari ini" note={w.cold.out > 0 ? `${count(w.cold.out)} tempat di luar batas suhu hari ini` : undefined} href="/logbook?tab=temperature" />}
        {/* with the temperature there are 12 cards: full rows of 2, 3 and 4 */}
        {w.incoming && w.counts && w.cold ? karantina : <LastCard of={w.incoming && w.counts ? "rest" : 3}>{karantina}</LastCard>}
      </KpiGrid>
      <HomeLists lists={lists} />
    </>
  );
}

function Pembelian({ d, w }: { d: PembelianHome; w: PembelianWaiting }) {
  const lists = pembelianLists(w, d.today);
  const below = Object.values(d.below_min_by_branch).reduce((a, b) => a + b, 0);
  return (
    <>
      <DashboardHeader title="Ringkasan Pembelian" scope={dayLong(d.today)} />
      <KpiGrid label="Perlu ditangani" cols={3} alone={!some(lists)}>
        {/* F1-03: Master Item filtered "Di bawah minimum" (nav PH PU AP); it shows one branch at a time with its own branch switch. The
            payload carries branch ids without names, so the split per branch stays on that page */}
        <KpiCard id="minimum" label="Di bawah minimum" value={`${count(below)} item`} note={below > 0 ? `di ${count(Object.values(d.below_min_by_branch).filter((n) => n > 0).length)} cabang` : undefined} href="/stok/item?tampil=rendah" />
        <KpiCard id="po" label="PO terbuka" value={count(d.po_open)} note="Terkirim atau diterima sebagian" href="/pembelian/po" />
        <LastCard of={3}><KpiCard id="utang" label="Utang jatuh tempo" value={rp(d.payables_due.outstanding)} note={`${count(d.payables_due.count)} faktur, jatuh tempo ≤ 7 hari`} href="/pembelian/utang" /></LastCard>
      </KpiGrid>
      <HomeLists lists={lists} />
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
      <DashboardHeader title="Ringkasan Audit" scope={`Bulan ini sejak ${date(d.month_from)}`} />
      <KpiGrid label="Perlu ditangani" cols={5}>
        <KpiCard id="diskon" label="Diskon manual" value={rp(d.manual_discounts.discount)} note={`${count(d.manual_discounts.count)} baris tagihan`} href={href} />
        <KpiCard id="batal" label="Tagihan dibatalkan" value={count(d.voids.count)} note="Bulan ini" href={href} />
        <KpiCard id="kas" label="Selisih kas" value={rp(d.cash_variance.absolute)} note={`${count(d.cash_variance.count)} shift berselisih`} href={href} />
        <KpiCard id="stok" label="Selisih stok" value={count(d.stock_variance.lines)} note={`${count(d.stock_variance.counts)} hitung stok`} href={href} />
        <LastCard of={5}><KpiCard id="hapus-buku" label="Hapus buku" value={rp(d.write_offs.amount)} note={`${count(d.write_offs.count)} piutang`} href={href} /></LastCard>
      </KpiGrid>
    </>
  );
}

/** `children`: what a home shows under its figures and reads for itself (the lists of Ringkasan Audit). */
export function RoleHomeView({ data, waiting = {}, children }: { data: RoleHome; waiting?: KlinisWaiting & ApotekWaiting & PembelianWaiting; children?: React.ReactNode }) {
  return (
    <DashboardPage as="div">
      {data.home === "klinis" ? <Klinis d={data} w={waiting} /> : data.home === "marketing" ? <Marketing d={data} /> : data.home === "apotek" ? <Apotek d={data} w={waiting} />
        : data.home === "pembelian" ? <Pembelian d={data} w={waiting} /> : <Audit d={data} />}
      {children}
    </DashboardPage>
  );
}
