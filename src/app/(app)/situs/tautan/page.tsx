// Situs Klinik › Tautan Booking: the link and the button a clinic puts on a site it already has. The lightest of the three ways (CLINIC-SITE.md 9.2):
// no key, nobody to ask, and the booking happens on the clinic's own booking page. Owner, Admin Pusat, Marketing.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormGuide, FormSection } from "../../../../components/templates/form-page";
import { CopyText } from "../../../../components/ui/copy-text";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { CHANNEL_LABEL, LINK_CHANNELS } from "../../../../modules/crm/sources/labels";
import { channelLink } from "../../../../modules/public-site/booking/model";
import { readableAccent } from "../../../../styles/tokens";
import { loadSitus } from "../data";
import { SitusFrame, TITLE } from "../frame";
import { offline } from "../labels";
import { LinkBuilder } from "./forms";

export const metadata: Metadata = { title: "Tautan Booking" };

// One booking link per channel (x-b-growth): a patient who books through it is counted under that source in Laporan Atribusi. The link holds the channel only.
function ChannelLinks({ origin }: { origin: string | null }) {
  return (
    <FormSection title="Tautan booking per saluran" description="Pasang di profil atau iklan saluran itu. Pasien baru dari tautan ini terhitung sendiri di Laporan Atribusi.">
      {!origin ? <p className="m-0 text-sm text-muted-foreground">Tautan muncul setelah situs terbit dan bisa dibuka calon pasien.</p> : (
        <ul aria-label="Tautan booking per saluran" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {LINK_CHANNELS.map((c) => (
            <li key={c} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <span className="grid min-w-0 flex-[1_1_16rem] gap-0.5 text-sm">
                <span className="font-medium">{CHANNEL_LABEL[c]}</span>
                <span className="text-muted-foreground [overflow-wrap:anywhere]">{channelLink(origin, c)}</span>
              </span>
              <CopyText text={channelLink(origin, c)} name={`Tautan ${CHANNEL_LABEL[c]}`} label="Salin Tautan" size="sm" />
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  );
}

async function Body() {
  const d = await loadSitus();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || !d.canEdit) return <PermissionState title={TITLE} object="Tautan Booking" roles={["marketing", "admin_pusat", "owner"]} role={d.role} />;
  const { view, address } = d;
  const live = view.site?.state === "published" && !offline(view) ? address : null;
  return (
    <SitusFrame d={d} part="tautan" side={<FormGuide title="Yang perlu diketahui" items={[
      ...(d.booking === "open" ? ["Pasien memilih jadwal, mengisi data, lalu menerima kode lewat WhatsApp di halaman booking klinik."] : []),
      "Janji dari tautan ini masuk ke jadwal seperti biasa dan terhitung sebagai Situs web di Laporan Atribusi.",
      "Halaman booking tidak bisa dibingkai (iframe) di situs lain. Itu melindungi pasien dari halaman tiruan.",
    ]} />}>
      {live ? (
        <LinkBuilder origin={live} accent={readableAccent(view.site?.accentHex).accent}
          branches={view.branches.filter((b) => b.inPublishWindow).map((b) => ({ value: b.slug, label: b.name }))}
          treatments={view.services.filter((x) => x.webField?.published && x.onlineBookable).map((x) => ({ value: x.webField!.publicSlug, label: x.name }))} />
      ) : <FormSection title="Tautan booking" description="Tautan muncul setelah situs klinik terbit dan bisa dibuka calon pasien.">{null}</FormSection>}
      <ChannelLinks origin={live} />
    </SitusFrame>
  );
}

export default function TautanPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense>
    </main>
  );
}
