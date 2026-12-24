// Keluarga / Wali (19 §2.4, UX-29 ▸ Keluarga; HYG-NAV-2): guardian–child links recorded at registration, grouped per guardian, with an
// in-browser name / MRN filter (the text never leaves the page). FO only; read-only (guardians are recorded in Pendaftaran Pasien and
// never edited). Masked phones, no clinical content; each child links to its profile.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ListPage, PageTitle } from "../../../../components/templates/templates";
import { LoadingList } from "../../../../components/ui/states";
import { LINK_CAP, loadKeluarga } from "./data";
import { Households } from "./list";
import { households } from "./model";

export const metadata: Metadata = { title: "Keluarga / Wali — Clinic Dashboard" };
const TITLE = "Keluarga / Wali";

async function Body() {
  const p = await loadKeluarga();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <ListPage title={TITLE} state={{ kind: "permission", object: "data keluarga dan wali", page: "/pasien/keluarga" }} />;
  const all = households(p.links);
  return (
    <ListPage title={TITLE} subtitle="Wali dan pasien yang didampinginya. Wali dicatat saat Pendaftaran Pasien."
      state={all.length === 0 ? { kind: "empty", message: "Belum ada wali tercatat.", action: "Daftarkan Pasien", actionHref: "/pasien/baru" } : { kind: "rows" }}>
      {/* lazy: the newest links are loaded; a server-side guardian search (POST) arrives if a clinic outgrows it. */}
      <Households all={all} note={p.links.length >= LINK_CAP ? `Hanya ${LINK_CAP} data wali terbaru yang ada di halaman ini. Wali lain terlihat di profil pasiennya, lewat Daftar Pasien.` : undefined} />
    </ListPage>
  );
}

export default function KeluargaPage() {
  return <Suspense fallback={<main className="grid w-full min-w-0 gap-4"><PageTitle title={TITLE} /><LoadingList rows={4} label="Memuat data keluarga" /></main>}><Body /></Suspense>;
}
