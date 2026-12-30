// The clinic's own site before it is published or saved (CLINIC-SITE.md 4.1): drawn for staff who edit the site, in the frame of Situs Klinik >
// Tampilan. The facts are those of the next publication, the look comes from the address. Outside the staff app's shell; nothing can be booked here.
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { withTenantContext } from "../../../../../db/rls/context";
import { appPool, requestContext } from "../../../../../modules/org/context/store";
import { previewPublicSite, resolvePublicDoctorsBySlug } from "../../../../../modules/public-site";
import { onlineBookingOpen } from "../../../../../modules/public-site/booking/open";
import { currentDesign } from "../../../../../modules/public-site/design";
import { siteLinks } from "../../../../../modules/public-site/links";
import { getSiteLook, normalizeLook } from "../../../../../modules/public-site/look";
import { askOf, buildPage, fixedSiteInfo, LEGAL_TITLE, type SiteInput } from "../../../../../modules/public-site/pages";
import { hasBar, SiteFrame } from "../../../../../site-designs/_parts/frame";
import { LegalText } from "../../../../../site-designs/_parts/legal";
import { TEXT_LINK, WRAP } from "../../../../../site-designs/_parts/style";
import { renderSitePage } from "../../../../../site-designs/_render";
import { SiteRoot } from "../../../../../site-designs/_root";
import type { LegalKind } from "../../../../../modules/public-site/links";
import { PREVIEW, previewHref } from "../../../../(app)/situs/tampilan/preview";

export const instant = false;
export const metadata: Metadata = { title: "Pratinjau Situs", robots: { index: false, follow: false }, referrer: "no-referrer" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: SP[string]) => (typeof v === "string" ? v : undefined);

export default async function SitePreviewPage({ params, searchParams }: { params: Promise<{ path?: string[] }>; searchParams: Promise<SP> }) {
  await connection();
  const [{ path = [] }, sp, rc] = [await params, await searchParams, await requestContext()];
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind !== "ok" || !["owner", "admin_pusat", "marketing"].includes(rc.active.context.actingRole)) notFound();
  const db = await appPool();
  const { site, saved, design } = await withTenantContext(db, rc.active.context, async (tx) => {
    const saved = await getSiteLook(tx);
    return { saved, site: saved && (await previewPublicSite(tx)), design: await currentDesign(tx) };
  });
  if (!saved || !site?.dto) notFound();
  const { dto } = site;
  const look = normalizeLook({
    mood: one(sp.suasana) ?? saved.mood, cover: one(sp.sampul) ?? saved.cover, order: one(sp.urutan)?.split(",") ?? saved.order,
    steps: sp.cara === undefined ? saved.steps : sp.cara === "1", accent: /^#[0-9a-f]{6}$/i.test(one(sp.warna) ?? "") ? one(sp.warna) : saved.accent, heroSmall: saved.heroSmall,
  });
  const input: SiteInput = {
    dto, look, licences: {}, now: new Date(), bookingOpen: (await onlineBookingOpen(dto.slug, db)) && dto.treatments.some((t) => t.bookable), // the buttons patients would see
    doctors: dto.sections.doctors ? await resolvePublicDoctorsBySlug(dto.slug, db) : [], // live, so only once the site is published
    links: siteLinks((to) => previewHref(to, look), (ref) => `${PREVIEW}/berkas/${ref.slice(ref.lastIndexOf("/") + 1)}`),
  };
  const ask = askOf(path, sp.kategori);
  const model = ask && ask !== "ours" ? buildPage(input, ask) : null;
  const legal = ask === "ours" && Object.hasOwn(LEGAL_TITLE, path[0]) ? (path[0] as LegalKind) : null;
  return (
    <SiteRoot mood={look.mood} accent={look.accent} bar={hasBar(model?.site ?? fixedSiteInfo(input, "legal"))}>
      {model ? renderSitePage(model, design) : (
        <SiteFrame site={fixedSiteInfo(input, "legal")}>
          {legal ? <LegalText title={LEGAL_TITLE[legal]} kind={legal} brand={dto.brand} page={dto.legalPages[legal]} builtAt={dto.builtAt} /> : (
            <div className={`${WRAP} grid gap-4 py-16`}>
              <h1>{ask === "ours" ? "Janji tidak dibuat dari pratinjau" : "Halaman ini belum ada"}</h1>
              <p className="max-w-[68ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)]">
                {ask === "ours" ? "Di situs yang sudah terbit, tombol ini membuka halaman booking." : "Bagian ini belum tampil di situs klinik."}
              </p>
              <p><a href={input.links.home} className={TEXT_LINK}>Kembali ke Beranda</a></p>
            </div>
          )}
        </SiteFrame>
      )}
    </SiteRoot>
  );
}
