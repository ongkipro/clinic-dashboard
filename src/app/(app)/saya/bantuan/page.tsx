// Bantuan (Saya › Bantuan, 19:229; HYG-NAV-1): short operational help — moving around the app, keyboard shortcuts, the state words, and
// who to ask. The text is static; only the links to Ganti Cabang and Ganti Peran follow what this person can switch to, as the Saya menu
// does. Clinic glossary (no store words).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FormRow, FormSection } from "../../../../components/templates/form-page";
import { TwoStacks } from "../../../../components/templates/settings-frame";
import { buttonVariants } from "../../../../components/ui/button";
import { StatusBadge, type StatusTone } from "../../../../components/ui/status-badge";
import { requestContext } from "../../../../modules/org/context/store";
import { SayaFrame } from "../frame";
import { roleAndBranch, sayaPages } from "../switches";
import { KlinikMuContact } from "./contact";

export const metadata: Metadata = { title: "Bantuan" };

// [title, text, optional links to the places the row names, optional badge as the app shows it]
// "switch" = the links to what this person can switch to; "klinikmu" = KlinikMu's public support contact.
type Item = [string, string, ({ href: string; label: string }[] | "switch" | "klinikmu")?, { tone: StatusTone; word: string }?];

// `wide`: only of use with a keyboard, so not shown on a phone.
export const HELP: { title: string; items: Item[]; wide?: true }[] = [
  { title: "Berpindah halaman", items: [
    ["Tab bawah (ponsel)", "Tab utama peran Anda; Menu berisi semua halaman lain dan Saya."],
    ["Menu samping (tablet & komputer)", "Grup halaman sesuai peran; halaman yang tidak bisa Anda pakai tidak ditampilkan."],
    ["Cari halaman", "Ketik nama halaman atau aksi di kolom cari. Nama pasien juga bisa dicari di sana bila peran Anda membuka Daftar Pasien."],
    ["Ganti cabang atau peran", "Bisa bila Anda memegang lebih dari satu cabang atau peran. Pilihannya ada di halaman Saya.", "switch"],
  ] },
  { title: "Arti status", items: [
    ["Menunggu persetujuan Owner", "Permintaan Anda sudah terkirim; peran yang disebut (misalnya Owner) memutuskannya di Persetujuan.", undefined, { tone: "warning", word: "Menunggu persetujuan Owner" }],
    ["Belum tersedia", "Angka belum bisa dihitung (bukan nol). Keterangan di bawahnya menyebut alasannya."],
    ["Anda tidak memiliki akses", "Peran aktif Anda tidak memegang halaman atau data ini."],
    ["Halaman ini sudah berganti klinik, peran atau cabang di tab lain", "Muat ulang halaman, lalu ulangi."],
  ] },
  { title: "Perlu bantuan lebih lanjut", items: [
    ["Akses atau peran", "Akses dan peran diatur oleh Owner atau Admin Pusat klinik Anda."],
    ["Data pasien atau rekam medis", "Hubungi Penanggung Jawab Klinik atau Perekam Medis."],
    ["Kendala aplikasi", "Staf menyampaikannya kepada Owner, lalu Owner menghubungi KlinikMu. Bila perlu, tim KlinikMu meminta sesi dukungan dan Owner menyetujuinya di Akses KlinikMu.", "klinikmu"],
  ] },
  { title: "Tampilan", items: [
    ["Kurangi transparansi", "Disimpan di perangkat ini saja.", [{ href: "/saya/tampilan", label: "Atur tampilan" }]],
    ["Ukuran teks", "Mengikuti pengaturan perangkat Anda."],
  ] },
  { title: "Pintasan papan ketik", wide: true, items: [
    ["Ctrl + K (⌘ + K)", "Buka pencarian dari halaman mana pun."],
    ["Ctrl + B (⌘ + B)", "Ciutkan atau lebarkan menu samping (tablet & komputer)."],
    ["Esc", "Tutup menu, pencarian atau panel."],
    ["Tab / Shift + Tab", "Pindah antar tombol dan isian."],
  ] },
];

const Links = ({ links }: { links: readonly { href: string; label: string }[] }) => (
  <span className="mt-2 flex flex-wrap gap-2">
    {links.map((l) => <Link key={l.href} href={l.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>{l.label}</Link>)}
  </span>
);
async function SwitchLinks() {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const pages = roleAndBranch((await sayaPages(rc.active)).pages);
  return pages.length > 0 ? <Links links={pages} /> : null;
}

export default function BantuanPage() {
  return (
    <SayaFrame on="/saya/bantuan" body="fill">
      <TwoStacks left={cards(HELP.filter((_, i) => i === 0 || i === 4))} right={cards(HELP.slice(1, 4))} />
    </SayaFrame>
  );
}

function cards(groups: typeof HELP) {
  return (
    <>
      {groups.map((g) => (
        <div key={g.title} className={cn("contents", g.wide && "max-[700px]:hidden")}>
          <FormSection title={g.title}>
            {g.items.map(([k, v, links, badge]) => (
              <FormRow key={k} label={k}>
                <div className="grid min-w-0 justify-items-start gap-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                  {badge && <StatusBadge tone={badge.tone} className="whitespace-normal">{badge.word}</StatusBadge>}
                  <p className="m-0">{v}</p>
                  {links === "switch" ? <Suspense><SwitchLinks /></Suspense> : links === "klinikmu" ? <Suspense><KlinikMuContact /></Suspense> : links && <Links links={links} />}
                </div>
              </FormRow>
            ))}
          </FormSection>
        </div>
      ))}
    </>
  );
}
