// The six persons of /untuk-siapa with the page the app opens for them (LANDING in src/components/shell/nav.ts). Four pages are pictures of the demo
// clinic; the queue of the doctor and the room of the nurse are drawn, because their rows carry the clock time at which the picture was taken.
import { Calculator, CalendarDays, ClipboardCheck, type LucideIcon, Pill, Sparkles, Stethoscope } from "lucide-react";
import type { ReactNode } from "react";
import apoteker from "../gambar/siapa-apoteker.webp";
import keuangan from "../gambar/siapa-keuangan.webp";
import owner from "../gambar/siapa-owner.webp";
import resepsionis from "../gambar/siapa-resepsionis.webp";
import { Exhibit, Shot } from "../_parts";
import { LINKS, type SitePath } from "../_site";

export type Role = { who: string; page: string; tone: string; icon: LucideIcon; view: ReactNode; asks: string; lines: string[]; href: SitePath; link: string };

const MARK = { good: "bg-[var(--success-soft)] text-[var(--success)]", wait: "bg-[var(--surface-2)] text-[var(--label)]", stop: "bg-[var(--danger-soft)] text-[var(--danger)]" } as const;
type Mark = { tone: keyof typeof MARK; label: string };
type Row = { name: string; note: string; marks: Mark[] };

/** A list of patients as the app groups it, drawn. */
function Queue({ title, groups }: { title: string; groups: { name: string; rows: Row[] }[] }) {
  return (
    <>
      <p className="m-0 text-[1.375rem] font-bold leading-tight tracking-tight">{title}</p>
      {groups.map((g) => (
        <div key={g.name} className="mt-4">
          <p className="m-0 text-[1rem] font-semibold text-[var(--label-2)]">{g.name}</p>
          <ul className="m-0 mt-1 list-none p-0">
            {g.rows.map((r) => (
              <li key={r.name} className="border-t border-[var(--border)] py-3">
                <p className="m-0 text-[1.0625rem] font-semibold leading-snug">{r.name}</p>
                <p className="m-0 text-[1rem] leading-snug text-[var(--label-2)]">{r.note}</p>
                <p className="m-0 mt-1.5 flex flex-wrap gap-2">
                  {r.marks.map((m) => <span key={m.label} className={`rounded-[var(--radius-field)] px-2.5 py-1 text-[0.9375rem] font-medium leading-snug ${MARK[m.tone]}`}>{m.label}</span>)}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

const DOCTOR = [
  { name: "Siap diperiksa", rows: [
    { name: "Dian Puspita", note: "Chemical peeling", marks: [{ tone: "stop", label: "1 catatan alergi" }, { tone: "good", label: "Siap diperiksa" }] },
    { name: "Bunga Maharani", note: "Sisa 1 sesi paket peeling", marks: [{ tone: "wait", label: "Tidak ada alergi tercatat" }, { tone: "good", label: "Siap diperiksa" }] },
  ] },
  { name: "Belum ditandatangani", rows: [{ name: "Okta Rosalina", note: "Diperiksa kemarin", marks: [{ tone: "wait", label: "Masih draf" }] }] },
] satisfies { name: string; rows: Row[] }[];
const NURSE = [
  { name: "Ruang Perawatan 1", rows: [
    { name: "Dian Puspita", note: "Chemical peeling", marks: [{ tone: "good", label: "Siap dimulai" }] },
    { name: "Galuh Prameswari", note: "Laser toning", marks: [{ tone: "wait", label: "Belum siap: pembayaran" }] },
  ] },
  { name: "Ruang belum ditentukan", rows: [{ name: "Winda Oktavia", note: "Facial", marks: [{ tone: "wait", label: "Belum siap: persetujuan" }] }] },
] satisfies { name: string; rows: Row[] }[];

export const ROLES: readonly Role[] = [
  { who: "Owner", page: "Ringkasan Owner", tone: "f1", icon: ClipboardCheck, asks: "“Ada yang perlu saya putuskan hari ini?”",
    view: <Shot pic={owner} name="Ringkasan Owner" alt="Ringkasan Owner untuk semua cabang: tiga persetujuan menunggu, uang masuk, layanan selesai, kunjungan pasien, dan rata-rata per tagihan" />,
    lines: ["Diskon, refund, dan komisi yang menunggu keputusan Anda terkumpul di satu daftar.", "Uang masuk dan layanan selesai dibandingkan dengan periode sebelumnya.", "Lihat semua cabang sekaligus, atau bandingkan satu dengan yang lain."], href: LINKS.komisi, link: "Komisi dan keuangan" },
  { who: "Resepsionis dan kasir", page: "Hari Ini", tone: "f2", icon: CalendarDays, asks: "“Siapa yang datang berikutnya?”",
    view: <Shot pic={resepsionis} name="Halaman Hari Ini" alt="Daftar pasien yang belum datang, dengan jam, nama, perawatan, dan tombol Pasien Datang di setiap baris" />,
    lines: ["Setiap janji tertulis dengan jam, nama, dan perawatannya.", "Pasien yang sudah memastikan datang diberi tanda.", "Kedatangan dicatat dengan satu tombol di baris pasien itu."], href: LINKS.jadwal, link: "Jadwal dan booking" },
  { who: "Dokter", page: "Antrean Dokter", tone: "f3", icon: Stethoscope, asks: "“Pasien mana yang sudah siap?”",
    view: <Exhibit name="Susunan Antrean Dokter"><Queue title="Antrean Dokter" groups={DOCTOR} /></Exhibit>,
    lines: ["Pasien yang siap diperiksa ada di urutan teratas.", "Catatan alergi terlihat di antrean, sebelum pasien dipanggil.", "Pemeriksaan yang belum Anda tandatangani tetap terdaftar sampai selesai."], href: LINKS.rekam, link: "Rekam medis" },
  { who: "Perawat dan terapis", page: "Ruang Saya", tone: "f3", icon: Sparkles, asks: "“Boleh mulai, atau masih ada yang kurang?”",
    view: <Exhibit name="Susunan Ruang Saya"><Queue title="Ruang Saya" groups={NURSE} /></Exhibit>,
    lines: ["Tertulis di samping nama pasien: siap dimulai, atau apa yang masih kurang.", "Pasien dikelompokkan menurut ruangnya.", "Yang belum mendapat ruang terlihat di kelompoknya sendiri."], href: LINKS.stok, link: "Bahan yang dipakai" },
  { who: "Apoteker", page: "Ringkasan Apotek", tone: "f4", icon: Pill, asks: "“Apa yang harus disiapkan lebih dulu?”",
    view: <Shot pic={apoteker} name="Ringkasan Apotek" alt="Ringkasan Apotek dengan jumlah yang perlu disiapkan, siap diserahkan, hampir kedaluwarsa, ditarik, dan suhu yang belum dicatat" />,
    lines: ["Resep dan permintaan bahan yang menunggu terhitung di Siapkan.", "Obat yang siap tetapi belum diserahkan dihitung terpisah.", "Batch yang hampir kedaluwarsa atau ditarik langsung terlihat."], href: LINKS.stok, link: "Stok dan apotek" },
  { who: "Keuangan", page: "Ringkasan Keuangan", tone: "f2", icon: Calculator, asks: "“Uangnya masuk lewat mana saja?”",
    view: <Shot pic={keuangan} name="Bagian Ringkasan Keuangan" alt="Bagian Ringkasan Keuangan dengan kewajiban prabayar, komisi terutang, dan uang masuk menurut tunai, EDC, paylater, QRIS, dan transfer" />,
    lines: ["Uang masuk dipecah menurut cara bayar, dari tunai sampai transfer.", "Paket dan saldo yang belum dipakai pasien tercatat sebagai kewajiban.", "Dana QRIS dan EDC yang sudah cair dicatat dari halaman yang sama."], href: LINKS.komisi, link: "Komisi dan keuangan" },
];

/** One rack at the start of the day: a coat for each person, and the page that opens for them. */
export const CoatRack = () => (
  <div className="@container rounded-[var(--radius-panel)] bg-[var(--surface)] px-3 pb-6 pt-5 shadow-[var(--shadow-panel)] min-[700px]:px-5">
    <ul className="m-0 grid list-none grid-cols-1 gap-y-6 p-0 @min-[17em]:grid-cols-2 @min-[27em]:grid-cols-3">
      {ROLES.map((r) => (
        <li key={r.who} className={`${r.tone} min-w-0 text-center`}>
          <span aria-hidden="true" className="relative block">
            <span className="absolute inset-x-0 top-0 h-1.5 bg-[var(--tint-done)]" />
            <svg viewBox="0 0 96 104" fill="none" focusable="false" className="relative mx-auto block h-[6.5rem] w-auto">
              <path d="M48 3v11" stroke="var(--label-2)" strokeWidth="4" strokeLinecap="round" />
              <path d="M48 13c-6 6-21 7-26 15L14 68h12l3-23v57h38V45l3 23h12l-8-40c-5-8-20-9-26-15Z" fill="var(--c)" />
              <path d="m40 18 8 13 8-13M48 31v71" stroke="var(--surface)" strokeWidth="2" opacity=".75" />
            </svg>
            <r.icon strokeWidth={2} className="absolute left-1/2 top-[3.35rem] size-7 -translate-x-1/2 rounded-full bg-[var(--surface)] p-1 text-[var(--c)]" />
          </span>
          <span className="mt-2 block px-1 text-[1.0625rem] font-semibold leading-snug">{r.who}</span>
          <span className="block px-1 text-[1rem] leading-snug text-[var(--label-2)]">{r.page}</span>
        </li>
      ))}
    </ul>
  </div>
);
