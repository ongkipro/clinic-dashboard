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
import { CardRows, Facts, WorkGrid } from "./parts";
import type { ApotekWaiting, KlinisWaiting, PembelianWaiting } from "./waiting";

const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
const count = (n: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 2 }).format(n);
const date = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${d.slice(0, 10)}T12:00:00Z`));
const dayLong = (d: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
// A count as a card's value; when it is zero, its words for the quiet line under the cards (parts.tsx WorkGrid).
const zero = (x: number, idle: string) => (x === 0 ? { idle } : {});
const n = (x: number, idle: string) => ({ value: count(x), ...zero(x, idle) });
const ROWS = 5; // rows of a list shown before "Tampilkan n lainnya"
// The first rows behind the figures stand under them; without any row the figures are alone.
const some = (lists: ReturnType<typeof apotekLists>) => lists.some((l) => l && l.rows.length > 0);

function Klinis({ d, w }: { d: KlinisHome; w: KlinisWaiting }) {
  // D-47 interim: the reader returns the correction id and the credential's display name only (no approval_id / staff_id: a
  // migration), so each row opens its filtered list — the late-correction approvals, the Kredensial segment — not a generic page
  const koreksi = "/persetujuan?jenis=record_late_correction";
  const kredensial = "/staf?segmen=kredensial";
  // An empty list is the 0 already in its count card, so it gets no card of its own. From t5 the figures stand beside the lists, or
  // over them when permits or devices bring lists too.
  const both = d.corrections_pending.length > 0 && d.credentials_expiring.length > 0;
  const more = klinisLists(w);
  const over = some(more);
  const list: { span: Span } = { span: both ? { t2: 6, t3: 6, t5: over ? 6 : 4 } : { t3: 12, t5: 6 } };
  const cells = fillRows([
    { key: "angka", span: { t3: 12, t5: over ? 12 : both ? 4 : 6 } as Span, figures: true, body: (
      <WorkGrid label="Perlu ditangani" cards={[
        { id: "keluhan", label: "Keluhan klinis terbuka", ...n(d.complaints_open, "keluhan klinis"), basis: "Belum selesai", href: "/keluhan" },
        // No late correction comes any more (0169), so the card counts everything this person decides in Persetujuan.
        w.approvals ? { id: "setuju", label: "Persetujuan menunggu", ...n(w.approvals.length + d.corrections_pending.length, "persetujuan"), basis: "Menunggu keputusan Anda", href: "/persetujuan" }
          : { id: "koreksi", label: "Koreksi menunggu", ...n(d.corrections_pending.length, "koreksi"), basis: "Menunggu persetujuan", href: koreksi },
        { id: "kredensial", label: "STR/SIP hampir habis", ...n(d.credentials_expiring.length, "STR/SIP hampir habis"), basis: "Habis dalam 60 hari", href: kredensial },
        { id: "satusehat", label: "SATUSEHAT ditolak", ...n(d.satusehat_rejected, "kiriman SATUSEHAT ditolak"), basis: "Gagal atau pengecualian", href: "/satusehat" },
        ...(w.permits ? [{ id: "tanpa-izin", label: "Staf tanpa izin lengkap", ...n(w.permits.n, "staf tanpa izin lengkap"), basis: "STR atau SIP belum berlaku", href: w.permits.href }] : []),
        ...(w.devices ? [{ id: "alat", label: "Jadwal alat terlewat", ...n(w.devices.n, "jadwal alat"), basis: "Kalibrasi atau perawatan", href: w.devices.href }] : []),
        { id: "insiden", label: "Insiden terbuka", ...n(d.incidents_open, "insiden"), basis: "Belum ditutup", href: "/keluhan/insiden" },
      ]} />
    ) },
    { key: "koreksi", ...list, body: d.corrections_pending.length > 0 && (
      <SectionCard id="rk-koreksi" title="Koreksi menunggu">
        <CardRows label="Koreksi menunggu" limit={ROWS}
          rows={d.corrections_pending.map((c) => ({ key: c.id, href: koreksi, person: true, title: c.requested_by, subtitle: `Diajukan ${date(c.requested_at)}` }))} />
      </SectionCard>
    ) },
    { key: "str", ...list, body: d.credentials_expiring.length > 0 && (
      <SectionCard id="rk-str" title="STR/SIP hampir habis">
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
            rows={d.promo_this_month.filter((p) => !p.code.startsWith("VCR-")).map((p) => ({ key: p.code, cells: { code: p.code, uses: `${count(p.uses)} kali`, discount: rp(p.discount) } }))} />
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
  return (
    <>
      <DashboardHeader title="Ringkasan Apotek" scope={dayLong(d.today)} />
      <WorkGrid label="Perlu ditangani" cards={[
        { id: "siapkan", label: "Siapkan", ...n(w.toPrepare ?? d.to_prepare, "obat dan bahan untuk disiapkan"), basis: "Pasien dan permintaan bahan yang menunggu", href: "/apotek/siapkan" },
        { id: "serahkan", label: "Serahkan", ...n(d.to_hand_over, "obat untuk diserahkan"), basis: "Siap diserahkan", href: "/apotek/serahkan" },
        { id: "pengembalian", label: "Pengembalian bahan", ...(d.returns_waiting === undefined ? { unavailable: "Angka ini belum dapat dibaca" } : n(d.returns_waiting, "pengembalian bahan")), basis: "Menunggu diterima atau dibuang", href: "/apotek/pengembalian" },
        { id: "kedaluwarsa", label: "Hampir kedaluwarsa", ...n(d.near_expiry, "batch hampir kedaluwarsa"), basis: "Batch dalam batas hari peringatan", href: "/stok/batch" },
        { id: "vial-lewat", label: "Vial lewat batas pakai", ...n(d.vials_lapsed, "vial lewat batas pakai"), basis: "Masih tercatat terbuka", href: "/stok/batch" },
        { id: "vial-24", label: "Vial mendekati batas", ...n(d.vials_due_24h, "vial mendekati batas"), basis: "Batas pakai dalam 24 jam", href: "/stok/batch" },
        { id: "penerimaan", label: "Penerimaan hari ini", ...n(d.po_received_today, "penerimaan barang hari ini"), basis: "Barang diterima hari ini", href: "/pembelian/penerimaan" },
        { id: "recall", label: "Penarikan Batch", ...n(d.batches_held.recalled, "penarikan batch"), basis: "Batch ditarik", href: "/stok/batch" },
        ...(w.incoming ? [{ id: "transfer", label: "Transfer masuk", ...n(w.incoming.n, "transfer masuk"), basis: "Dalam perjalanan ke cabang ini", href: w.incoming.href }] : []),
        ...(w.counts ? [{ id: "hitungan", label: "Hitungan jatuh tempo", ...n(w.counts.n, "hitungan stok"), basis: "Item yang perlu dihitung", href: w.counts.href }] : []),
        // a temperature outside its limits needs somebody although every place was recorded: the card stays
        ...(w.cold ? [{ id: "suhu", label: "Suhu belum dicatat", ...(w.cold.out > 0 ? { value: count(w.cold.missing), note: `${count(w.cold.out)} tempat di luar batas suhu hari ini` } : n(w.cold.missing, "catatan suhu")), basis: "Tempat simpan, hari ini", href: "/logbook?tab=temperature" }] : []),
        { id: "karantina", label: "Karantina", ...n(d.batches_held.quarantined, "karantina"), basis: "Karantina atau suhu menyimpang", href: "/stok/batch" },
      ]} />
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
      <WorkGrid label="Perlu ditangani" cards={[
        // F1-03: Master Item filtered "Di bawah minimum" (nav PH PU AP); it shows one branch at a time with its own branch switch. The
        // payload carries branch ids without names, so the split per branch stays on that page
        { id: "minimum", label: "Di bawah minimum", value: `${count(below)} item`, ...(below > 0 ? { note: `di ${count(Object.values(d.below_min_by_branch).filter((x) => x > 0).length)} cabang` } : { idle: "item di bawah minimum" }), href: "/stok/item?tampil=rendah" },
        { id: "po", label: "PO terbuka", ...n(d.po_open, "PO terbuka"), note: "Terkirim atau diterima sebagian", href: "/pembelian/po" },
        { id: "utang", label: "Utang jatuh tempo", value: rp(d.payables_due.outstanding), note: `${count(d.payables_due.count)} faktur, jatuh tempo ≤ 7 hari`,
          ...(d.payables_due.count === 0 && d.payables_due.outstanding === 0 ? { idle: "utang jatuh tempo dalam 7 hari" } : {}), href: "/pembelian/utang" },
      ]} />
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
      <WorkGrid label="Perlu ditangani" none="Tidak ada bulan ini" cards={[
        { id: "diskon", label: "Diskon manual", value: rp(d.manual_discounts.discount), note: `${count(d.manual_discounts.count)} baris tagihan`, ...zero(d.manual_discounts.count, "diskon manual"), href },
        { id: "batal", label: "Tagihan dibatalkan", ...n(d.voids.count, "tagihan dibatalkan"), note: "Bulan ini", href },
        { id: "kas", label: "Selisih kas", value: rp(d.cash_variance.absolute), note: `${count(d.cash_variance.count)} shift berselisih`, ...zero(d.cash_variance.count, "selisih kas"), href },
        { id: "stok", label: "Selisih stok", value: count(d.stock_variance.lines), note: `${count(d.stock_variance.counts)} hitung stok`, ...zero(d.stock_variance.lines, "selisih stok"), href },
        { id: "hapus-buku", label: "Hapus buku", value: rp(d.write_offs.amount), note: `${count(d.write_offs.count)} piutang`, ...zero(d.write_offs.count, "hapus buku"), href },
      ]} />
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
