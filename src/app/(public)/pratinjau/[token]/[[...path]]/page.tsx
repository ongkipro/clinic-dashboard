// Preview of a custom design (CLINIC-SITE.md 6.4): /pratinjau/<token>/... on the booking host, linked from Konsol Vendor > Desain Situs Klinik. The signed
// token names the clinic and the design; only published content is drawn, nothing can be booked, and patients keep the site they have.
import { connection } from "next/server";
import { EdgePage } from "../../../../../components/edge-page";
import { appPool } from "../../../../../modules/org/context/store";
import { designOpened } from "../../../../../modules/public-site/design";
import { type DesignPreview, readPreviewToken } from "../../../../../modules/public-site/design-preview";
import { siteLinks } from "../../../../../modules/public-site/links";
import { askOf, buildPage, fixedSiteInfo, type PageAsk, type SiteInput } from "../../../../../modules/public-site/pages";
import type { PageModel } from "../../../../../site-designs/_contract";
import { hasBar, SiteFrame } from "../../../../../site-designs/_parts/frame";
import { TEXT_LINK, WRAP } from "../../../../../site-designs/_parts/style";
import { type Drawn, drawPage } from "../../../../../site-designs/_render";
import { SiteRoot } from "../../../../../site-designs/_root";
import { loadPublicSite, siteInput } from "../../../[slug]/_load";

export const instant = false;

/** Every page this clinic has, drawn by the design: the first reason why one of them fell back, or null. */
function firstFault(input: SiteInput, design: DesignPreview): string | null {
  const { treatments, branches } = input.dto;
  const asks: PageAsk[] = [{ page: "home" }, { page: "treatments" }, { page: "doctors" }, { page: "branches" }, ...treatments.map((t) => ({ page: "treatment" as const, slug: t.slug })),
    ...input.doctors.map((d) => ({ page: "doctor" as const, slug: d.slug })), ...branches.map((b) => ({ page: "branch" as const, slug: b.slug }))];
  for (const ask of asks) {
    const model = buildPage(input, ask);
    const reason = model && drawPage(model, design).reason;
    if (reason) return `${ask.page} ${reason}`;
  }
  return null;
}

function Note({ drawn }: { drawn: Drawn | null }) {
  const page = !drawn || drawn.custom ? "" : drawn.reason ? " Halaman ini gagal digambar oleh desainnya, jadi tampil dengan tampilan standar." : " Halaman ini memakai tampilan standar.";
  return (
    <p role="note" className="bg-[var(--label)] px-4 py-3 text-center text-[0.9375rem] font-medium leading-snug text-white">
      {`Pratinjau, belum tampil untuk pasien.${page}`}
    </p>
  );
}

export default async function PreviewPage({ params, searchParams }: { params: Promise<{ token: string; path?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection(); // the time below is the time of the request
  const { token, path = [] } = await params;
  const design = readPreviewToken(decodeURIComponent(token));
  if (!design) return <EdgePage title="Pratinjau tidak bisa dibuka">Tautannya sudah berakhir atau tidak lengkap. Minta tautan baru ke KlinikMu.</EdgePage>;
  const site = await loadPublicSite(design.slug);
  if (site.state !== "published") return <EdgePage title="Situs klinik ini belum tampil">Pratinjau memakai isi situs yang sudah terbit. Terbitkan dulu situsnya di menu Situs, lalu buka lagi tautan ini.</EdgePage>;

  const base = `/pratinjau/${token}`;
  const input: SiteInput = { ...(await siteInput(site)), links: siteLinks((to) => (to === "/" ? base : base + to), (ref) => `${base}/berkas${ref}`) };
  const ask = askOf(path, (await searchParams).kategori);
  const model: PageModel | null = ask && ask !== "ours" ? buildPage(input, ask) : null;
  const drawn = model && drawPage(model, design);
  if (drawn?.reason) console.error("site-designs: preview fell back", { design: design.key, page: model?.page, reason: drawn.reason });
  if (ask !== "ours" && ask?.page === "home") {
    const fault = firstFault(input, design);
    if (fault) console.error("site-designs: not ready", { design: design.key, fault });
    else await designOpened(await appPool(), design.slug, design);
  }
  return (
    <SiteRoot mood={site.look.mood} accent={site.look.accent} bar={hasBar(model?.site ?? fixedSiteInfo(input, "legal"))}>
      <Note drawn={drawn} />
      {drawn?.node ?? (
        <SiteFrame site={fixedSiteInfo(input, "legal")}>
          <div className={`${WRAP} grid gap-4 py-16`}>
            <h1>{ask === "ours" ? "Halaman ini sama di semua desain" : "Halaman ini tidak ada"}</h1>
            <p className="max-w-[68ch] text-[1.0625rem] leading-relaxed text-[var(--label-2)]">
              {ask === "ours" ? "Booking dan kebijakan tidak ikut diubah oleh desain khusus. Di pratinjau, janji tidak bisa dibuat." : "Bagian ini belum terbit di situs klinik."}
            </p>
            <p><a href={base} className={TEXT_LINK}>Kembali ke beranda pratinjau</a></p>
          </div>
        </SiteFrame>
      )}
    </SiteRoot>
  );
}
