// Situs Klinik admin workspace (UX-50, PR-64, PR-65; T-123).
// Roles: owner, admin_pusat, marketing, facility_head (clinical review of treatment web copy).
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { buttonVariants } from "../../../components/ui/button";
import { BlockedState, LoadingList } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { withTenantContext } from "../../../db/rls/context";
import { renderedContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { checklist, checkTreatment, getSiteAdminView } from "../../../modules/public-site";
import { PublishControls, ServiceWebFieldCard, SiteSettingsForm } from "./forms";
import { SiteMediaForms } from "./media-form";

export const metadata: Metadata = { title: "Situs Klinik — Clinic Dashboard" };

const ALLOWED_ROLES = new Set(["owner", "admin_pusat", "marketing", "facility_head"]);

async function Body() {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") {
    return (
      <BlockedState
        reason="Sesi Anda belum memiliki peran aktif."
        unblock="Hubungi Owner atau Admin Pusat."
      />
    );
  }
  // Scope is per acting role (identity.ts: app.roles carries the acting role only), as on every other page.
  const role = rc.active.context.actingRole;
  if (!ALLOWED_ROLES.has(role)) {
    return (
      <BlockedState
        reason="Anda tidak memiliki akses ke pengelolaan Situs Klinik"
        unblock="Halaman ini hanya tersedia untuk Marketing, Admin Pusat, Owner, dan Penanggung Jawab Klinik"
      />
    );
  }

  const ctx = renderedContext(rc.active.context);
  const view = await withTenantContext(await appPool(), rc.active.context, (db) => getSiteAdminView(db));
  const activeBranchCount = view.branches.filter((b) => b.inPublishWindow).length;
  const siteState = view.site?.state ?? "draft";
  const canApproveClinical = role === "owner" || role === "facility_head";
  // site_save_settings / site_save_web_field / site_publish admit owner, admin_pusat and marketing only (0136); the
  // facility head reviews treatment copy and approves it, nothing else.
  const canEdit = role !== "facility_head";

  // F2-08 (a): the four-row compliance checklist (CHECKLIST / checklist(), rules.ts) over the treatments marked for
  // the public site, run before Terbitkan. It lints the saved copy only; publishPublicSite still rebuilds and lints the
  // locked facts server-side (DEC-128), so this panel informs and never decides.
  const marked = view.services.filter((s) => s.webField?.published);
  const checks = checklist(
    marked.map((s) => {
      const wf = s.webField!;
      return {
        name: s.name,
        violations: checkTreatment({
          slug: wf.publicSlug,
          name: s.name,
          purpose: wf.purpose,
          performedBy: wf.performedBy,
          durationMin: s.durationMin,
          downtime: wf.downtime,
          sessions: wf.sessions,
          intervalDays: wf.intervalDays,
          contraindications: s.contraindications,
          priceNote: wf.priceNote,
          heroPhoto: wf.heroPhoto,
          heroAlt: wf.heroAlt,
          caption: wf.caption,
          // The admin view already compares the stored review with the current artifact (0136 site_admin_view).
          clinicalReview: wf.clinicalReviewCurrent
            ? { state: "approved", reviewedVersion: s.activeVersion, currentVersion: s.activeVersion, reviewedArtifactHash: wf.currentArtifactSha }
            : { state: "pending", reviewedVersion: null, currentVersion: s.activeVersion },
          publishPrice: wf.publishPrice,
          tariffListAllowed: view.site?.tariffListAllowed ?? false,
          branchPrice: null, // branch prices are not in the admin view; priceNote is linted again at publish
        }),
      };
    }),
  );
  const blockers = [
    ...(!view.counselGateOpen ? [{ text: "bukti pendapat hukum situs klinik belum disetujui", href: "/kepatuhan", link: "Buka Kepatuhan" }] : []),
    ...(activeBranchCount === 0 ? [{ text: "belum ada cabang dalam masa tayang di situs", href: "/pengaturan/cabang", link: "Atur di Data Cabang" }] : []),
  ];

  return (
    <div className="grid min-w-0 gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 content-start gap-1">
          <h1 className="m-0 text-2xl font-bold leading-8 tracking-[-0.02em] text-foreground [overflow-wrap:anywhere]">Situs Klinik</h1>
          <p className="m-0 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {canEdit
              ? "Atur halaman publik klinik dari data cabang dan katalog terverifikasi sesuai Permenkes 1787/2010."
              : "Tinjau teks klinis tiap perawatan sebelum terbit di situs klinik. Isi situs diatur oleh Marketing, Admin Pusat, atau Owner."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={siteState === "published" ? "success" : siteState === "unpublished" ? "warning" : "neutral"}>
            {siteState === "published"
              ? `Terbit v${view.site?.publishedVersion ?? 1}`
              : siteState === "unpublished"
                ? "Diturunkan"
                : "Draf"}
          </StatusBadge>
          {canEdit && (
            <Link href="/situs/promo" className={cn(buttonVariants({ variant: "outline" }), "no-underline")}>
              Kode Promo
            </Link>
          )}
        </div>
      </header>

      {blockers.length > 0 && (
        <BlockedState
          reason={`Situs belum bisa diterbitkan: ${blockers.map((b) => b.text).join("; ")}`}
          unblock={canEdit ? "Bukti pendapat hukum disetujui di Kepatuhan; masa tayang cabang diatur di Data Cabang" : "Owner atau Admin Pusat dapat membukanya"}
        />
      )}

      {canEdit && (
        <SiteSettingsForm
          ctx={ctx}
          site={view.site}
          suggestedSlug={view.suggestedSlug}
          counselGateOpen={view.counselGateOpen}
        />
      )}

      {/* HYG-AUDIT-10: needs the site row (Simpan first). */}
      {canEdit && view.site && <SiteMediaForms ctx={ctx} heroPhoto={Boolean(view.site.heroPhoto)} logo={Boolean(view.site.logo)} />}

      <section aria-labelledby="situs-ceklis" className="grid w-full max-w-3xl min-w-0 gap-3 rounded-[var(--radius-group)] border border-border bg-card p-5 shadow-xs">
        <div className="grid min-w-0 gap-1">
          <h2 id="situs-ceklis" className="m-0 text-base font-semibold text-foreground">Ceklis kepatuhan</h2>
          <p className="m-0 text-sm text-muted-foreground">
            {marked.length === 0
              ? "Belum ada perawatan yang ditandai tampil di situs."
              : `Dari teks tersimpan ${marked.length} perawatan yang ditandai tampil di situs. Pemeriksaan ulang terjadi saat diterbitkan.`}
          </p>
        </div>
        <ul aria-label="Ceklis kepatuhan" className="m-0 grid min-w-0 list-none gap-0 p-0">
          {checks.map((c) => (
            <li key={c.id} className="grid min-w-0 gap-1 border-b border-[var(--separator)] py-2.5 last:border-b-0 [border-bottom-width:0.5px]">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{c.label}</span>
                <StatusBadge tone={c.pass ? "success" : "danger"}>{c.pass ? "Lolos" : "Belum lolos"}</StatusBadge>
              </div>
              {c.failing.length > 0 && (
                <ul className="m-0 grid list-disc gap-0.5 pl-5 text-xs text-muted-foreground">
                  {c.failing.map((f, i) => (
                    <li key={i} className="[overflow-wrap:anywhere]">{f}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </section>

      {canEdit && (
        <PublishControls
          ctx={ctx}
          state={siteState}
          counselGateOpen={view.counselGateOpen}
          hasActiveBranch={activeBranchCount > 0}
          blockers={blockers}
        />
      )}

      <section className="grid gap-3">
        <h2 className="m-0 text-base font-semibold text-foreground">Konten Publik Perawatan</h2>
        {view.services.length === 0 ? (
          <p className="m-0 w-full max-w-3xl rounded-[var(--radius-group)] border border-border bg-card p-5 text-sm text-muted-foreground shadow-xs">
            Belum ada layanan aktif di katalog.
          </p>
        ) : (
          <div className="grid gap-4">
            {view.services.map((svc) => (
              <ServiceWebFieldCard
                key={svc.itemId}
                ctx={ctx}
                service={svc}
                canApproveClinical={canApproveClinical}
                canEdit={canEdit}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function SitusPage() {
  return (
    <main className="mx-auto grid w-full max-w-[1200px] min-w-0 gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body />
      </Suspense>
    </main>
  );
}
