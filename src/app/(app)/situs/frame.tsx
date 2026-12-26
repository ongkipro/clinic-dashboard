// The frame of Situs Klinik: title, state of the site and the sections as a settings column (Identitas, Tampilan, Perawatan, Persetujuan Dokter,
// Alamat Situs, Tautan Booking, Sambungan API, Penerbitan). Each role reads only the sections it may open. A site patients cannot open says so in the head, with the way to the cause.
import { Globe, IdCard, Link2, MousePointerClick, Palette, Plug, Sparkles, Stethoscope } from "lucide-react";
import { SettingsFrame } from "../../../components/templates/settings-frame";
import { PageTitle } from "../../../components/templates/templates";
import type { SitusPage } from "./data";
import { offline } from "./labels";

export const TITLE = "Situs Klinik";
export type SitusOk = Extract<SitusPage, { kind: "ok" }>;
export type SitusPart = "identitas" | "tampilan" | "perawatan" | "dokter" | "alamat" | "tautan" | "sambungan-api" | "penerbitan";

export function SitusFrame({ d: { view, role, canEdit }, part, side, body, children }: { d: SitusOk; part: SitusPart; side?: React.ReactNode; body?: "fill"; children: React.ReactNode }) {
  const state = view.site?.state ?? "draft";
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
        {children}
      </SettingsFrame>
    </>
  );
}
