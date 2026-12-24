// Pengaturan › {group} (19 §2.17, PR-38). The page itself is group-view.tsx, which /pengaturan shows too.
import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingList } from "../../../../components/ui/states";
import { groupOf } from "../../../../modules/settings/registry";
import { SettingsGroup, SettingsMain } from "../group-view";

type Props = { params: Promise<{ grup: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

// The heading is "Pengaturan" on every section, so the document title names the section (also what a screen reader hears after a link).
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const group = groupOf((await params).grup);
  return { title: `Pengaturan${group ? ` ${group.label}` : ""} — Clinic Dashboard` };
}

async function Body({ params, searchParams }: Props) {
  const { cabang } = await searchParams;
  return <SettingsGroup slug={(await params).grup} cabang={typeof cabang === "string" ? cabang : undefined} />;
}

export default function PengaturanGroupPage(props: Props) {
  return (
    <SettingsMain>
      <Suspense fallback={<LoadingList rows={4} />}>
        <Body {...props} />
      </Suspense>
    </SettingsMain>
  );
}
