// Pengaturan (19 §2.17): the setting groups the acting role has rows in.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageTitle, Row, RowList } from "../../../components/templates/templates";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { loadIndex } from "./data";

export const metadata: Metadata = { title: "Pengaturan — Clinic Dashboard" };

// The subtitle names what is inside (a count said nothing: "4 pengaturan").
const inside = (names: string[]) => `${names.slice(0, 2).join(" · ")}${names.length > 2 ? ` · +${names.length - 2} lainnya` : ""}`;

async function Body() {
  const p = await loadIndex();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="pengaturan" />;
  return (
    <RowList label="Kelompok pengaturan">
      {p.groups.map((g) => <Row key={g.slug} href={`/pengaturan/${g.slug}`} title={g.label} subtitle={inside(g.names)} />)}
    </RowList>
  );
}

export default function PengaturanPage() {
  return (
    // A grouped list of 16 rows reads as a list, not a workspace: the 760 px column (as the Saya hub).
    <main className="mx-auto grid w-full max-w-[760px] min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <PageTitle title="Pengaturan" />
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </main>
  );
}
