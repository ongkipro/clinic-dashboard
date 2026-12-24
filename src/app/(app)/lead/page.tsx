// Lead without an open lead (UX-18): the lists are @daftar/page.tsx. Here, beside the leads from t4, the place of the lead and the campaigns
// they came from with their counts, which the list's own read brings along.
import type { Metadata } from "next";
import { Suspense } from "react";
import { CardRows } from "../../../components/dashboard/rows-card";
import { SectionCard } from "../../../components/dashboard/section-card";
import { ChooseRecord } from "../../../components/templates/choose-record";
import { leadFilter, loadLeads } from "./data";
import { CHANNEL } from "./labels";

export const metadata: Metadata = { title: "Lead & Pipeline — Clinic Dashboard" };
type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

async function Campaigns({ searchParams }: Props) {
  const sp = await searchParams;
  if (sp.segmen !== undefined) return null; // Tindak Lanjut and Kampanye fill the page
  const { stage, scope } = leadFilter(sp);
  const d = await loadLeads(stage, scope).catch(() => null); // the same read as the list, which says that it failed
  if (d?.kind !== "ok" || !d.campaigns?.campaigns.length) return null;
  return (
    <SectionCard id="asal-kampanye" title="Kampanye" description="Jumlah lead yang datang dari tiap kampanye." link={{ label: "Lihat semua", href: "/lead?segmen=kampanye" }}>
      <CardRows label="Lead per kampanye" limit={5} rows={d.campaigns.campaigns.map((c) => ({ key: c.id, href: null, title: c.name, subtitle: `${CHANNEL[c.channel] ?? c.channel} · ${c.leads} lead${c.active ? "" : " · nonaktif"}` }))} />
    </SectionCard>
  );
}

export default function LeadPage(props: Props) {
  return (
    <ChooseRecord title="Pilih lead" text="Kontak, tahap, dan langkah berikutnya muncul di sini.">
      <Suspense fallback={null}><Campaigns {...props} /></Suspense>
    </ChooseRecord>
  );
}
