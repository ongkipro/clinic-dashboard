// Bantuan (Saya › Bantuan, 19:229; HYG-NAV-1): short operational help — moving around the app, keyboard shortcuts, the state words, and
// who to ask. Static; no tenant data. Clinic glossary (no store words).
import type { Metadata } from "next";
import Link from "next/link";
import { PageTitle } from "../../../../components/templates/templates";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";

export const metadata: Metadata = { title: "Bantuan — Clinic Dashboard" };

// [title, text, optional links to the places the row names, optional badge as the app shows it]
type Item = [string, string, { href: string; label: string }[]?, { tone: StatusTone; word: string }?];

export const HELP: { title: string; items: Item[] }[] = [
  { title: "Berpindah halaman", items: [
    ["Tab bawah (ponsel)", "Tab utama peran Anda; Menu berisi semua halaman lain dan Saya."],
    ["Menu samping (tablet & komputer)", "Grup halaman sesuai peran; halaman yang tidak bisa Anda pakai tidak ditampilkan."],
    ["Cari halaman", "Ketik nama halaman, pasien atau aksi di kolom cari."],
    ["Ganti cabang atau peran", "Bila Anda memegang lebih dari satu cabang atau peran.", [{ href: "/saya/cabang", label: "Ganti Cabang" }, { href: "/saya/peran", label: "Ganti Peran" }]],
  ] },
  { title: "Pintasan papan ketik", items: [
    ["Ctrl + K (⌘ + K)", "Buka pencarian dari halaman mana pun."],
    ["Ctrl + B (⌘ + B)", "Ciutkan atau lebarkan menu samping (tablet & komputer)."],
    ["Esc", "Tutup menu, pencarian atau panel."],
    ["Tab / Shift + Tab", "Pindah antar tombol dan isian."],
  ] },
  { title: "Arti status", items: [
    ["Menunggu persetujuan Owner", "Permintaan Anda sudah terkirim; peran yang disebut (misalnya Owner) memutuskannya di Persetujuan.", undefined, { tone: "warning", word: "Menunggu persetujuan Owner" }],
    ["Belum tersedia", "Angka belum bisa dihitung (bukan nol). Keterangan di bawahnya menyebut alasannya."],
    ["Anda tidak memiliki akses", "Peran aktif Anda tidak memegang halaman atau data ini."],
    ["Halaman ini sudah berganti klinik, peran atau cabang di tab lain", "Muat ulang halaman, lalu ulangi."],
  ] },
  { title: "Perlu bantuan lebih lanjut", items: [
    ["Akses atau peran", "Hubungi Owner atau Admin Pusat klinik Anda."],
    ["Data pasien atau rekam medis", "Hubungi Penanggung Jawab Klinik atau Perekam Medis."],
    ["Kendala aplikasi", "Hubungi Owner. Bila perlu, tim KlinikMu meminta sesi dukungan dan Owner menyetujuinya di Akses Vendor."],
  ] },
  { title: "Tampilan", items: [
    ["Kurangi transparansi dan ukuran teks", "Diatur per perangkat.", [{ href: "/saya/tampilan", label: "Atur tampilan" }]],
  ] },
];

export default function BantuanPage() {
  return (
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
      <PageTitle title="Bantuan" />
      {HELP.map((g, i) => (
        <section key={g.title} aria-labelledby={`bantuan-${i}`} className="grid min-w-0 gap-2">
          <h2 id={`bantuan-${i}`} className="m-0 text-base font-semibold text-foreground">{g.title}</h2>
          <dl className="m-0 grid min-w-0 gap-0 rounded-[var(--radius-group)] border border-border bg-card p-0 shadow-xs">
            {g.items.map(([k, v, links, badge]) => (
              <div key={k} className="grid min-w-0 gap-0.5 border-b border-[var(--separator)] px-4 py-3 last:border-b-0 [border-bottom-width:0.5px]">
                <dt className="font-medium [overflow-wrap:anywhere]">
                  {badge ? <StatusBadge tone={badge.tone} className="whitespace-normal">{badge.word}</StatusBadge> : k}
                </dt>
                <dd className="m-0 text-[var(--label-2)] [overflow-wrap:anywhere]">
                  {v}
                  {links?.map((l, j) => (
                    <span key={l.href}>
                      {j === 0 ? " " : " · "}
                      <Link href={l.href} className="font-semibold text-[var(--tint)]">{l.label}</Link>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </main>
  );
}
