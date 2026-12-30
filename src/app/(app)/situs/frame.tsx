// The frame of Situs Klinik: title, state of the site and the sections as a settings column (Identitas, Tampilan, Perawatan, Persetujuan Dokter,
// Alamat Situs, Tautan Booking, Sambungan API, Penerbitan). Each role reads only the sections it may open. A site patients cannot open says so in the head, with the way to the cause.
import { Globe, IdCard, Link2, MousePointerClick, Palette, Plug, Sparkles, Stethoscope } from "lucide-react";
import Link from "next/link";
import { SettingsFrame } from "../../../components/templates/settings-frame";
import { PageTitle } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { Notice } from "../../../components/ui/notice";
import type { SitusPage } from "./data";
import { offline } from "./labels";

export const TITLE = "Situs Klinik";
export type SitusOk = Extract<SitusPage, { kind: "ok" }>;
export type SitusPart = "identitas" | "tampilan" | "perawatan" | "dokter" | "alamat" | "tautan" | "sambungan-api" | "penerbitan";

const BOOKING_PARTS = new Set<SitusPart>(["identitas", "penerbitan", "tautan"]);
const LIST_ID = new Intl.ListFormat("id", { type: "conjunction" });

function bookingNotice(booking: SitusOk["booking"], role: SitusOk["role"]) {
  if (booking === "no_code") {
    return <Notice tone="warning">Booking online belum dibuka. KlinikMu masih menyiapkan cara mengirim kode. Sementara itu tombol di situs membuka WhatsApp cabang.</Notice>;
  }
  if (booking === "hidden") {
    return <Notice tone="warning">Booking online tertutup karena halaman Perawatan tidak ditampilkan. Centang Tampilkan halaman Perawatan di Identitas, lalu terbitkan lagi.</Notice>;
  }
  if (booking === "no_service") {
    const canOpenCatalog = role === "owner" || role === "admin_pusat";
    return (
      <Notice tone="warning" action={canOpenCatalog && <Link prefetch={false} href="/layanan" className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Buka Master Layanan</Link>}>
        {canOpenCatalog
          ? "Belum ada layanan yang bisa dibooking online. Tandai di Master Layanan."
          : "Belum ada layanan yang bisa dibooking online. Minta Owner atau Admin Pusat menandainya di Master Layanan."}
      </Notice>
    );
  }
  if (booking === "no_page") {
    return (
      <Notice tone="warning" action={<Link prefetch={false} href="/situs?bagian=perawatan" className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>Buka Perawatan</Link>}>
        Booking online belum bisa dipakai. Belum ada layanan yang tampil di situs, sudah ditinjau, dan bisa dibooking di cabang yang tayang.
      </Notice>
    );
  }
  return null;
}

export function SitusFrame({ d: { view, role, canEdit, booking, waiting }, part, side, body, children }: { d: SitusOk; part: SitusPart; side?: React.ReactNode; body?: "fill"; children: React.ReactNode }) {
  const state = view.site?.state ?? "draft";
  const notice = canEdit && BOOKING_PARTS.has(part) ? bookingNotice(booking, role) : null;
  const waitingNotice = canEdit && waiting.length > 0 ? (
    <Notice
      tone="warning"
      action={part !== "penerbitan" && (
        <Link prefetch={false} href="/situs?bagian=penerbitan" className={`${buttonVariants({ variant: "outline", size: "sm" })} no-underline`}>
          Buka Penerbitan
        </Link>
      )}
    >
      {`Perubahan di ${LIST_ID.format(waiting)} belum tampil di situs.`}
    </Notice>
  ) : null;
  return (
    <>
      <PageTitle
        title={TITLE}
        status={offline(view) ? { tone: "warning", label: "Tidak bisa dibuka pasien" } : state === "published" ? { tone: "success", label: "Terbit" } : state === "unpublished" ? { tone: "warning", label: "Diturunkan" } : { tone: "draft", label: "Draf" }}
        subtitle={canEdit ? "Halaman klinik yang dibaca calon pasien." : "Tinjau teks klinis tiap perawatan sebelum terbit di situs klinik."}
        secondary={offline(view) && part !== "penerbitan" ? [{ label: "Lihat Penyebabnya", href: "/situs?bagian=penerbitan", icon: <Globe /> }] : []}
      />
      <SettingsFrame label="Bagian situs" side={side} body={body} items={[
        // The facility head has no Identitas: it holds forms only the editors may send.
        ...(canEdit ? [{ label: "Identitas", href: "/situs", icon: <IdCard />, active: part === "identitas" }] : []),
        ...(canEdit ? [{ label: "Tampilan", href: "/situs/tampilan", icon: <Palette />, active: part === "tampilan" }] : []),
        { label: "Perawatan", href: "/situs?bagian=perawatan", icon: <Sparkles />, active: part === "perawatan" },
        // doctor_listing_list (0138) does not admit marketing
        ...(role !== "marketing" ? [{ label: "Persetujuan Dokter", href: "/situs/dokter", icon: <Stethoscope />, active: part === "dokter" }] : []),
        ...(canEdit ? [{ label: "Alamat Situs", href: "/situs/alamat", icon: <Link2 />, active: part === "alamat" }] : []),
        ...(canEdit ? [{ label: "Tautan Booking", href: "/situs/tautan", icon: <MousePointerClick />, active: part === "tautan" }] : []),
        ...(role === "owner" || role === "admin_pusat" ? [{ label: "Sambungan API", href: "/situs/sambungan-api", icon: <Plug />, active: part === "sambungan-api" }] : []),
        { label: "Penerbitan", href: "/situs?bagian=penerbitan", icon: <Globe />, active: part === "penerbitan" },
      ]}>
        {notice}
        {waitingNotice}
        {children}
      </SettingsFrame>
    </>
  );
}
