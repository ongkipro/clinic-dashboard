// Metadata, structured data and the outer frame that the routes of a clinic's public site share (UX-51, PR-64, PR-65; T-123). A design draws the page
// between them (src/site-designs); links carry no slug (DOM-1).
// Finding #8: NEUTRAL_NOT_FOUND_META is byte-identical across unknown, unpublished, suspended, revoked-counsel, and expired-branch states.
import type { Metadata } from "next";
import { cache, type ReactNode } from "react";
import { hasBar, SiteFrame } from "../../../site-designs/_parts/frame";
import { LegalText } from "../../../site-designs/_parts/legal";
import { type DesignChoice, renderSitePage } from "../../../site-designs/_render";
import { SiteRoot } from "../../../site-designs/_root";
import type { PageModel, Picture } from "../../../site-designs/_contract";
import { appPool } from "../../../modules/org/context/store";
import type { LegalTemplateKind, PublicSiteDto } from "../../../modules/public-site";
import { resolveHostName, siteUrl } from "../../../modules/public-site/hosts";
import { fixedSiteInfo, LEGAL_TITLE } from "../../../modules/public-site/pages";
import { SHARE_SIZE, sharePictureRef } from "../../../modules/public-site/share-picture";
import { legalWords } from "../../../modules/public-site/structured";
import { loadPublicSite, type PublishedSite, siteInput } from "./_load";
import { PublicPixelGate } from "./_pixel-gate";

export { loadPublicSite } from "./_load";

export const NEUTRAL_NOT_FOUND_META: Metadata = {
  title: "Halaman tidak ditemukan",
  description: "Halaman yang Anda cari tidak tersedia.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

const mainHost = cache(async (slug: string) => (await resolveHostName({ kind: "sub", name: slug }, await appPool()))?.main ?? null);
/** The full address of a page on the clinic's main address (DOM-6), for canonical, share data and structured data. `path` has no slug. */
export async function pageUrl(slug: string, path: string): Promise<string | null> {
  const main = await mainHost(slug);
  return main && siteUrl(main, path);
}
/** The same for many paths of one page; without a main address the bare path. */
export async function urlOf(slug: string): Promise<(path: string) => string> {
  const main = await mainHost(slug);
  return (path) => (main ? siteUrl(main, path) : path);
}

/** Title, description, canonical and share data of a page that may be found by search engines. Without a photo the shared link shows the clinic's name on its colour. */
export async function pageMeta(site: PublicSiteDto, path: string, text: { title: string; description: string }, picture?: Picture | null): Promise<Metadata> {
  const url = await pageUrl(site.slug, path);
  const live = picture ? null : await loadPublicSite(site.slug); // the same read as the page's
  const shown = picture !== undefined ? picture : live?.state === "published" && live.look.cover === "foto" && site.heroPhoto ? { src: site.heroPhoto, alt: `Suasana ${site.brand}` } : null;
  const name = !shown && live?.state === "published" ? sharePictureRef({ slug: site.slug, brand: site.brand, accent: live.look.accent }) : null;
  const images = !url ? null : shown ? [{ url: new URL(shown.src, url).href, ...(shown.alt ? { alt: shown.alt } : {}) }] : name && [{ url: new URL(name, url).href, ...SHARE_SIZE, alt: site.brand }];
  return {
    ...text,
    referrer: "no-referrer",
    ...(url ? { metadataBase: new URL(url), alternates: { canonical: url } } : {}),
    openGraph: { type: "website", locale: "id_ID", siteName: site.brand, ...text, ...(url ? { url, ...(images ? { images } : {}) } : {}) },
  };
}

export function safeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** A page drawn by the clinic's design inside the wrapper no design can leave out. `pixel`: the address of a page that may ask for measuring (PR-39:
    home and branch pages only). */
export function DrawnPage({ site, model, design, ld, pixel }: { site: PublishedSite; model: PageModel; design: DesignChoice; ld?: Record<string, unknown>; pixel?: string }) {
  return (
    <SiteRoot mood={site.look.mood} accent={site.look.accent} bar={hasBar(model.site)} after={pixel && (
      <PublicPixelGate slug={site.slug} pathname={pixel} clinicName={site.dto.brand} metaPixelId={site.metaPixelId} gaMeasurementId={site.gaMeasurementId}
        pixelConfigRevision={site.pixelConfigRevision} />
    )}>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(ld) }} />}
      {renderSitePage(model, design)}
    </SiteRoot>
  );
}

/** Booking and the policies: always ours, in the clinic's colour and mood (CLINIC-SITE.md 1). */
export async function FixedPage({ site, kind, channel, children }: { site: PublishedSite; kind: "booking" | "legal"; channel?: unknown; children: ReactNode }) {
  return (
    <SiteRoot mood={site.look.mood} accent={site.look.accent} bar>
      <SiteFrame site={fixedSiteInfo(await siteInput(site, kind, channel), kind)}>{children}</SiteFrame>
    </SiteRoot>
  );
}

/** Metadata and page of one policy; the three routes differ by the kind only. */
export async function legalMeta(slug: string, kind: LegalTemplateKind): Promise<Metadata> {
  const site = await loadPublicSite(slug);
  return site.state === "published" ? pageMeta(site.dto, `/${kind}`, legalWords(site.dto, kind)) : NEUTRAL_NOT_FOUND_META;
}
export function LegalPage({ site, kind, channel }: { site: PublishedSite; kind: LegalTemplateKind; channel?: unknown }) {
  return (
    <FixedPage site={site} kind="legal" channel={channel}>
      <LegalText title={LEGAL_TITLE[kind]} kind={kind} brand={site.dto.brand} page={site.dto.legalPages[kind]} builtAt={site.dto.builtAt} />
    </FixedPage>
  );
}
