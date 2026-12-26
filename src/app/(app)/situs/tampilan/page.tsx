// Situs Klinik > Tampilan (CLINIC-SITE.md 4.1): mood, colour, cover and order of the clinic's public site, with the site itself beside the choices.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { FormSection } from "../../../../components/templates/form-page";
import { LoadingList, PermissionState } from "../../../../components/ui/states";
import { withTenantContext } from "../../../../db/rls/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { previewPublicSite } from "../../../../modules/public-site";
import { currentDesign } from "../../../../modules/public-site/design";
import { getSiteLook } from "../../../../modules/public-site/look";
import { loadSitus } from "../data";
import { SitusFrame, TITLE } from "../frame";
import { BackToDefault, LookForm } from "./form";

export const metadata: Metadata = { title: "Tampilan Situs" };

async function Body() {
  const [d, rc] = [await loadSitus(), await requestContext()];
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden" || !d.canEdit || rc.kind !== "ok") return <PermissionState title={TITLE} object="Tampilan Situs" roles={["marketing", "admin_pusat", "owner"]} role={d.kind === "ok" ? d.role : d.role} />;
  const { look, own, left, ready } = await withTenantContext(await appPool(), rc.active.context, async (db) => {
    const look = await getSiteLook(db);
    const site = look && (await previewPublicSite(db));
    return { look, own: await currentDesign(db), left: site?.left ?? [], ready: Boolean(site?.dto) };
  });
  return (
    <SitusFrame d={d} part="tampilan" body="fill">
      {own && (
        <FormSection title="Situs ini memakai desain khusus"
          description={d.role === "owner" ? "Suasana, urutan, dan gambar pembuka di bawah berlaku untuk booking dan untuk tampilan standar. Warna berlaku di semua halaman." : "Hanya Owner yang bisa kembali ke tampilan standar."}>
          {d.role === "owner" ? <BackToDefault ctx={d.ctx} /> : null}
        </FormSection>
      )}
      {look ? <LookForm ctx={d.ctx} look={look} left={left} ready={ready} live={d.view.site?.state === "published"} />
        : <FormSection title="Tampilan" description="Bisa dipilih setelah identitas situs disimpan.">{null}</FormSection>}
    </SitusFrame>
  );
}

export default function TampilanSitusPage() {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}><Body /></Suspense>
    </main>
  );
}
