// The frame of Situs Klinik: title, state of the site and the sections as a settings column (Identitas, Perawatan, Persetujuan Dokter,
// Penerbitan). Each role reads only the sections it may open. A site patients cannot open says so in the head, with the way to the cause.
import { Globe, IdCard, Sparkles, Stethoscope } from "lucide-react";
import { SettingsFrame } from "../../../components/templates/settings-frame";
import { PageTitle } from "../../../components/templates/templates";
import type { SitusPage } from "./data";
import { offline } from "./labels";

export const TITLE = "Situs Klinik";
export type SitusOk = Extract<SitusPage, { kind: "ok" }>;
export type SitusPart = "identitas" | "perawatan" | "dokter" | "penerbitan";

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
        { label: "Perawatan", href: "/situs?bagian=perawatan", icon: <Sparkles />, active: part === "perawatan" },
        // doctor_listing_list (0138) does not admit marketing
        ...(role !== "marketing" ? [{ label: "Persetujuan Dokter", href: "/situs/dokter", icon: <Stethoscope />, active: part === "dokter" }] : []),
        { label: "Penerbitan", href: "/situs?bagian=penerbitan", icon: <Globe />, active: part === "penerbitan" },
      ]}>
        {children}
      </SettingsFrame>
    </>
  );
}
