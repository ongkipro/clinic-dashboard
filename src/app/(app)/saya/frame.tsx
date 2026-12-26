// Volum's settings page for a person's own settings: Profil & Keamanan, Tampilan and Bantuan side by side. No data: Tampilan and Bantuan
// render without a reader.
import { CircleHelp, Palette, UserRound } from "lucide-react";
import { SettingsFrame } from "../../../components/templates/settings-frame";
import { PageTitle } from "../../../components/templates/templates";

const ITEMS = [
  { href: "/saya/keamanan", label: "Profil & Keamanan", icon: <UserRound aria-hidden="true" />, note: "Data diri, kata sandi, kode verifikasi dan perangkat yang sedang masuk." },
  { href: "/saya/tampilan", label: "Tampilan", icon: <Palette aria-hidden="true" />, note: "Cara aplikasi tampil di perangkat ini." },
  { href: "/saya/bantuan", label: "Bantuan", icon: <CircleHelp aria-hidden="true" />, note: "Cara berpindah halaman, arti status dan siapa yang bisa ditanya." },
] as const;

/** `body`: how a wide page is used (settings-frame.tsx): its cards in pairs, or a body that arranges itself. */
export function SayaFrame({ on, body = "pair", children }: { on: (typeof ITEMS)[number]["href"]; body?: "fill" | "pair"; children: React.ReactNode }) {
  const page = ITEMS.find((i) => i.href === on)!;
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title={page.label} subtitle={page.note} />
      <SettingsFrame label="Pengaturan saya" body={body} items={ITEMS.map(({ href, label, icon }) => ({ href, label, icon, active: href === on }))}>{children}</SettingsFrame>
    </main>
  );
}
