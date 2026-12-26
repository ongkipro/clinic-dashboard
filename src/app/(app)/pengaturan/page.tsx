// Pengaturan (19 §2.17): the settings page opens on the first section the acting role has, as Volum's; the others are in the column.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoadingList, PermissionState } from "../../../components/ui/states";
import { loadIndex } from "./data";
import { settingsSections } from "./frame";
import { SettingsGroup, SettingsMain } from "./group-view";

export const metadata: Metadata = { title: "Pengaturan" };

async function Body() {
  const p = await loadIndex();
  if (p.kind === "redirect") redirect(p.to);
  if (p.kind === "forbidden") return <PermissionState object="pengaturan" page="/pengaturan" role={p.role} />;
  const first = settingsSections(p.role).find((s) => s.href.startsWith("/pengaturan/") && s.id.startsWith("set-"));
  return first ? <SettingsGroup slug={first.href.split("/").pop()!} /> : null;
}

export default function PengaturanPage() {
  return (
    <SettingsMain>
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body />
      </Suspense>
    </SettingsMain>
  );
}
