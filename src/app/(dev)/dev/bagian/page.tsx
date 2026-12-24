// The page parts gallery: one example of every part that many pages share (person cell, record head, settings frame, form rows, link cards,
// worklist rows, states with a scene, figures with a chart), with synthetic data. Development only, as /dev/templat.
// ?bagian=angka|daftar|samping|kerja|catatan|rumah|kolom|pengaturan|formulir|tautan|kosong|ditolak shows one of them.
import { Boxes, Building2, CalendarPlus, ChartColumn, Clock, CreditCard, FileText, MessageCircle, Percent, Printer, Upload, UserPlus, Users } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { HariTenangScene, PintuKhususScene } from "@/components/art/scenes";
import { BarList } from "@/components/dashboard/bar-list";
import { ChartCard } from "@/components/dashboard/chart-card";
import { DetailPart } from "@/components/dashboard/figure-detail";
import { FigureShares, FigureTrend } from "@/components/dashboard/figure-trend";
import { KpiCard, KpiGrid } from "@/components/dashboard/kpi-card";
import { DashboardHeader, DashboardPage } from "@/components/dashboard/page";
import { HomeLists } from "@/components/dashboard/rows-card";
import type { ChartSeries } from "@/components/dashboard/series";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { UntilTier } from "@/components/templates/data-table";
import { FormColumns, FormFoot, FormRow, FormSection } from "@/components/templates/form-page";
import { ItemCell, PersonCell } from "@/components/templates/person";
import { LinkCards, RowMenu, TableOrRows, WorkRow } from "@/components/templates/rows";
import { SettingsFrame } from "@/components/templates/settings-frame";
import { DetailPage, ListPage, PageTitle, RowList } from "@/components/templates/templates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { VisitTrack } from "@/components/visit-track/visit-track";

export const metadata: Metadata = { title: "Galeri Bagian", robots: { index: false, follow: false } };

const HERE = "/dev/bagian";
const PAGE = "grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4";
const STAFF = [
  { id: "1", name: "Rina Oktaviani (FO/Kasir Kemang)", role: "FO/Kasir", branch: "Klinik Estetika Kemang", on: true },
  { id: "2", name: "dr. Larasati Kusumawardhani", role: "Dokter", branch: "Klinik Estetika Kemang, Klinik Estetika Senopati", on: true },
  { id: "3", name: "Maya", role: "Terapis", branch: "Klinik Estetika Senopati", on: false },
];
const state = (on: boolean) => <StatusBadge tone={on ? "success" : "neutral"}>{on ? "Aktif" : "Nonaktif"}</StatusBadge>;
const field = (id: string, label: string, help: string | undefined, value: string, error?: string) => (
  // The markup of ui/field.tsx, whose render function a server page cannot pass.
  <div data-slot="field" className="grid min-w-0 content-start gap-2">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    <Input id={id} name={id} defaultValue={value} aria-invalid={error ? true : undefined} />
    {error && <p id={`${id}-e`} className="m-0 text-sm text-destructive">{error}</p>}
    {help && <p id={`${id}-h`} className="m-0 text-xs text-muted-foreground">{help}</p>}
  </div>
);

// Eight weeks with a week nobody could read and one below Rp0.
const WEEKS = [["2 Nov–8 Nov", 41, 30], ["9 Nov–15 Nov", 52, 38], ["16 Nov–22 Nov", 47, 44], ["23 Nov–29 Nov", -6, 41], ["30 Nov–6 Des", 58, null], ["7 Des–13 Des", 63, 52], ["14 Des–20 Des", 60, 57], ["21 Des–24 Des", 72, 61]] as const;
const jt = (n: number | null) => (n === null ? null : n * 1_000_000);
const rp = (n: number | null) => (n === null ? "Belum tersedia" : `${n < 0 ? "-" : ""}Rp${Math.abs(n * 1_000_000).toLocaleString("id-ID")}`);
const MONEY: readonly ChartSeries[] = [{ key: "k1", label: "Uang masuk", color: 1 }, { key: "k2", label: "Layanan selesai", color: 2, dashed: true }];
const perWeek = (i: 1 | 2, subject: "main" | "care") => <DetailPart title="8 minggu terakhir"><BarList label="Per minggu" subject={subject} items={WEEKS.map((w) => ({ key: w[0], label: w[0], value: rp(w[i]), amount: jt(w[i]) }))} /></DetailPart>;

const PARTS: Record<string, () => React.ReactNode> = {
  // The figures of a home with their trends, quick details and the chart that is read above its plot.
  angka: () => (
    <DashboardPage as="section">
      <KpiGrid label="Angka utama" cols={4}>
        <KpiCard id="k1" label="Uang masuk" basis="Minggu ini" value={rp(72)} href={HERE} delta={{ direction: "naik", text: "Naik 20% dibanding minggu lalu" }} trend={<FigureTrend id="k1" values={WEEKS.map((w) => jt(w[1]))} />} detail={perWeek(1, "main")} />
        <KpiCard id="k2" label="Layanan selesai" basis="Minggu ini" value={rp(61)} href={HERE} delta={{ direction: "naik", text: "Naik 7% dibanding minggu lalu" }} trend={<FigureTrend id="k2" values={WEEKS.map((w) => jt(w[2]))} />} detail={perWeek(2, "care")} />
        <KpiCard id="k4" label="Piutang" basis="Posisi hari ini" value={rp(9)} href={HERE} note="Lebih dari 90 hari: Rp1.000.000" trend={<FigureShares values={[5, 2, 1, 1]} />} />
        <KpiCard id="k5" label="Kewajiban prabayar" basis="Posisi hari ini" value={rp(92)} href={HERE} note="Paket kedaluwarsa ≤ 30 hari: Rp6.000.000" />
      </KpiGrid>
      <ChartCard id="tren" title="Uang masuk melebihi layanan selesai di 6 dari 8 minggu" description="Per minggu, dalam rupiah" series={MONEY}
        table={{ caption: "Uang per minggu", columns: [{ id: "w", label: "Minggu" }, { id: "k1", label: "Uang masuk", numeric: true }, { id: "k2", label: "Layanan selesai", numeric: true }], rows: WEEKS.map((w) => ({ key: w[0], cells: { w: w[0], k1: rp(w[1]), k2: rp(w[2]) } })) }}>
        <TrendChart series={MONEY} format="rupiah" label="Grafik mingguan uang masuk dan layanan selesai" data={WEEKS.map((w) => ({ label: w[0], k1: jt(w[1]), k2: jt(w[2]) }))} />
      </ChartCard>
    </DashboardPage>
  ),
  daftar: () => (
    <ListPage as="section" title="Staf" subtitle="Orang yang bekerja di klinik, peran dan cabangnya." primaryAction={{ label: "Undang", href: HERE, icon: <UserPlus /> }} secondary={[{ label: "Impor", href: HERE, icon: <Upload /> }]}
      search={{ name: "q", label: "Cari nama atau peran", action: HERE }} state={{ kind: "rows" }}>
      <TableOrRows label="Semua staf" rows={STAFF} rowKey={(r) => r.id}
        columns={[
          { id: "nama", label: "Nama", cell: (r) => <PersonCell name={r.name} role={r.role} detail={r.role} href={HERE} /> },
          { id: "cabang", label: "Cabang", cell: (r) => r.branch },
          { id: "status", label: "Status", cell: (r) => state(r.on) },
          { id: "aksi", label: "Aksi", cell: (r) => <RowMenu label={`Aksi untuk ${r.name}`} links={[{ label: "Buka profil", href: HERE }]} /> },
        ]}
        row={(r) => <WorkRow key={r.id} person name={r.name} role={r.role} detail={`${r.role} · ${r.branch}`} href={HERE} badge={state(r.on)} />} />
    </ListPage>
  ),
  // A list with columns that give way (`at` with UntilTier) and a side column from t5.
  samping: () => (
    <ListPage as="section" title="Lead" subtitle="Calon pasien dari semua sumber." primaryAction={{ label: "Tambah Lead", href: HERE, icon: <UserPlus /> }}
      search={{ name: "q", label: "Cari nama", action: HERE }} state={{ kind: "rows" }}
      side={{ content: <FormSection title="Kampanye"><FormRow label="Promo Desember">12 lead</FormRow><FormRow label="Rujukan pasien">4 lead</FormRow></FormSection> }}>
      <TableOrRows label="Semua lead" rows={STAFF} rowKey={(r) => r.id}
        columns={[
          { id: "nama", label: "Lead", cell: (r) => <PersonCell name={r.name} role={r.role} href={HERE} detail={<><UntilTier at="t3">Situs web</UntilTier><UntilTier at="t4">{r.branch}</UntilTier></>} /> },
          { id: "sumber", label: "Sumber", at: "t3", cell: () => "Situs web" },
          { id: "cabang", label: "Cabang", at: "t4", cell: (r) => r.branch },
          { id: "status", label: "Status", cell: (r) => state(r.on) },
        ]}
        row={(r) => <WorkRow key={r.id} person name={r.name} role={r.role} detail={`Situs web · ${r.branch}`} href={HERE} badge={state(r.on)} />} />
    </ListPage>
  ),
  // The lists behind the figures of a home that has figures only. A list with its open record beside it needs an address of its own: see /persetujuan.
  rumah: () => (
    <DashboardPage as="section">
      <DashboardHeader title="Ringkasan Apotek" scope="Rabu, 24 Desember 2026" />
      <KpiGrid label="Perlu ditangani" cols={4}>
        <KpiCard id="siapkan" label="Siapkan" value="7" basis="Menunggu disiapkan" href={HERE} />
        <KpiCard id="serahkan" label="Serahkan" value="1" basis="Siap diserahkan" href={HERE} />
        <KpiCard id="batch" label="Hampir kedaluwarsa" value="2" basis="Batch dalam batas hari peringatan" href={HERE} />
        <KpiCard id="recall" label="Recall" value="0" basis="Batch ditarik" href={HERE} />
      </KpiGrid>
      <HomeLists lists={[
        { id: "l-siapkan", title: "Siapkan", href: HERE, total: 7, rows: STAFF.map((r) => ({ key: r.id, href: HERE, person: true, title: r.name, subtitle: "Datang 09.10 · 2 bahan" })) },
        { id: "l-serahkan", title: "Serahkan", href: HERE, rows: [{ key: "1", href: HERE, person: true, title: "Sinta Contoh", subtitle: "Krim malam · 1 pot" }] },
        { id: "l-batch", title: "Hampir kedaluwarsa", href: HERE, rows: [{ key: "1", href: HERE, title: "Serum Vitamin C", subtitle: "SRM-2026-01 · 12 Jan 2027" }, { key: "2", href: HERE, title: "Masker", subtitle: "MSK-04 · 20 Jan 2027" }] },
        { id: "l-recall", title: "Recall", href: HERE, rows: [] },
      ]} />
    </DashboardPage>
  ),
  // A record: side sections and history get a column each from t5.
  kolom: () => (
    <DetailPage as="section" title="Serum Vitamin C" avatar={<Boxes />} subtitle="SR-001 · Produk" back={{ label: "Master Item", href: HERE }} auditHref={HERE}
      sections={[
        { id: "sisa", label: "Sisa", content: <p className="m-0">24 botol.</p> },
        { id: "batas", label: "Batas minimum", side: true, content: <p className="m-0">8 botol</p> },
        { id: "simpan", label: "Penyimpanan", side: true, content: <p className="m-0">Rak A</p> },
        { id: "pemasok", label: "Pemasok", side: true, content: <p className="m-0">PT Contoh</p> },
      ]}
      timeline={[{ at: "2026-12-23T03:30:00Z", label: "Barang masuk", detail: "24 botol" }]} />
  ),
  kerja: () => (
    <section className={PAGE}>
      <PageTitle title="Hari Ini" subtitle="Pasien yang datang dan yang masih ditunggu." action={{ label: "Buat Janji", href: HERE, icon: <CalendarPlus /> }} />
      <RowList label="Sedang berjalan">
        <WorkRow lead="09.00" person name="Sinta Contoh" detail="RM KMG-000123 · Peeling Wajah" href={HERE} badge={<StatusBadge tone="warning">Datang 08.52</StatusBadge>}
          next={<Button variant="outline" size="sm">Panggil</Button>} more={<RowMenu label="Aksi lain untuk Sinta Contoh" links={[{ label: "Buka profil", href: HERE }]} />}>
          <VisitTrack states={{ Daftar: "selesai", Dokter: "berjalan" }} />
        </WorkRow>
        <WorkRow lead="10.30" person name="Dewi Contoh Panjang Sekali Namanya" detail="RM KMG-000124 · Konsultasi" href={HERE}
          next={<Button variant="outline" size="sm">Pasien Datang</Button>} more={<Button variant="ghost" size="sm">Batalkan</Button>} />
        <WorkRow name="Botol serum 30 ml" detail="Sisa 4 dari batas 10" next={<Button variant="outline" size="sm">Pesan lagi</Button>} />
      </RowList>
    </section>
  ),
  catatan: () => (
    <DetailPage as="section" title="Sinta Contoh" avatar subtitle="RM KMG-000123 · 32 tahun · Perempuan" status={{ tone: "success", label: "Aktif" }} back={{ label: "Daftar Pasien", href: HERE }}
      facts={[["Cabang pendaftaran", "Klinik Estetika Kemang"], ["Kunjungan terakhir", "12 Des 2026"], ["Saldo", "Rp1.250.000"]]}
      primaryAction={{ label: "Buat Janji", href: HERE, icon: <CalendarPlus /> }} secondary={[{ label: "Pesan WhatsApp", href: HERE, icon: <MessageCircle /> }, { label: "Paket & Saldo", href: HERE, icon: <CreditCard /> }]}
      sections={[
        { id: "identitas", label: "Identitas", content: <p className="m-0">Nama lengkap, tanggal lahir, alamat.</p> },
        { id: "kunjungan", label: "Kunjungan", content: <p className="m-0">Peeling Wajah, sesi 2 dari 6.</p> },
        { id: "kontak", label: "Kontak", side: true, content: <p className="m-0">0812 0000 0000</p> },
        { id: "wali", label: "Wali", side: true, content: <p className="m-0">Tidak ada wali.</p> },
      ]} />
  ),
  pengaturan: () => (
    <section className={PAGE}>
      <PageTitle title="Pengaturan" subtitle="Atur cara kerja klinik Anda." />
      <SettingsFrame label="Bagian pengaturan" items={[
        { href: `${HERE}?bagian=pengaturan`, label: "Jam Buka", icon: <Clock />, active: true, group: "Klinik" },
        { href: HERE, label: "Cabang", icon: <Building2 />, group: "Klinik" },
        { href: HERE + "?a", label: "Dokumen & Struk", icon: <Printer />, group: "Kasir" },
        { href: HERE + "?b", label: "Diskon", icon: <Percent />, group: "Kasir" },
      ]}>
        <FormSection title="Jam Buka" description="Dipakai untuk jadwal dan booking online."
          foot={<FormFoot note="Perubahan berlaku mulai besok."><Button variant="ghost" size="sm">Batal</Button><Button size="sm">Simpan</Button></FormFoot>}>
          {field("buka", "Jam buka", "Jam pertama yang bisa dipilih pasien.", "09.00")}
          {field("tutup", "Jam tutup", undefined, "26.00", "Isi jam antara 00.00 dan 24.00.")}
          <FormRow label="Hari Minggu" help="Klinik tutup setiap hari Minggu."><Button variant="outline" size="sm">Ubah</Button></FormRow>
        </FormSection>
      </SettingsFrame>
    </section>
  ),
  formulir: () => (
    <section className={PAGE}>
      <PageTitle title="Tambah Item" subtitle="Layanan atau produk baru di daftar harga." back={{ label: "Katalog & Harga", href: HERE }} secondary={[{ label: "Impor dari Spreadsheet", href: HERE, icon: <Upload /> }]} />
      {/* a real page has its <form> here */}
      <div role="group" className="grid min-w-0 gap-4" aria-label="Item baru">
        <FormColumns side={<FormSection title="Pajak" description="Boleh diisi nanti." stacked>{field("ppn", "PPN", undefined, "11")}</FormSection>}>
          <FormSection title="Umum" description="Nama dan harga yang dilihat pasien." stacked>
            {field("nama", "Nama", "Contoh: Peeling Wajah", "")}
            {field("harga", "Harga", undefined, "350.000")}
          </FormSection>
        </FormColumns>
        <FormFoot note="Item baru langsung bisa dijual."><Button variant="ghost">Batal</Button><Button>Simpan</Button></FormFoot>
      </div>
    </section>
  ),
  tautan: () => (
    <section className={PAGE}>
      <PageTitle title="Laporan" subtitle="Pilih laporan yang ingin Anda lihat." />
      <LinkCards label="Daftar laporan" items={[
        { href: HERE, title: "Penjualan & Uang", note: "Uang masuk dan layanan selesai per cabang", icon: <ChartColumn /> },
        { href: HERE + "?a", title: "Stok", note: "Nilai stok dan yang hampir habis", icon: <Boxes /> },
        { href: HERE + "?b", title: "Pasien", icon: <Users /> },
        { href: HERE + "?c", title: "Audit", note: "Diskon, tagihan batal, refund", icon: <FileText /> },
      ]} />
      <RowList label="Item">{[<li key="1" className="px-4 py-2"><ItemCell name="Serum Vitamin C" code="SR-001 · Produk" href={HERE} /></li>]}</RowList>
    </section>
  ),
  kosong: () => <ListPage as="section" title="Antrean" subtitle="Pasien yang menunggu dipanggil." state={{ kind: "empty", message: "Belum ada pasien yang menunggu.", action: "Pasien Datang", actionHref: HERE, art: <HariTenangScene /> }} />,
  ditolak: () => <ListPage as="section" title="Daftar Pasien" state={{ kind: "permission", object: "daftar pasien", page: "/pasien/baru", role: "doctor", art: <PintuKhususScene /> }} />,
};

async function Parts({ searchParams }: { searchParams: Promise<{ bagian?: string }> }) {
  const { bagian } = await searchParams;
  const shown = bagian && Object.hasOwn(PARTS, bagian) ? [bagian] : Object.keys(PARTS);
  return shown.map((k) => <div key={k} className="min-w-0">{PARTS[k]()}</div>);
}

export default function BagianPage({ searchParams }: { searchParams: Promise<{ bagian?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    // No shell here, so the page declares the container the shell declares elsewhere (ADAPTIVE.md 1).
    <div className="min-[700px]:@container/page">
      <main className="mx-auto grid w-full max-w-[calc(160em+48px)] min-w-0 grid-cols-[minmax(0,1fr)] gap-14 bg-background p-4 min-[700px]:p-6">
        <Suspense><Parts searchParams={searchParams} /></Suspense>
      </main>
    </div>
  );
}
