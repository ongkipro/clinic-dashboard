// Situs Klinik admin workspace (UX-50, PR-64, PR-65; T-123): Identitas, Perawatan and Penerbitan as sections of frame.tsx (?bagian=); one
// treatment's text is edited and reviewed on its own page (perawatan/[itemId]). Roles: data.ts.
import { cn } from "cn";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TriangleAlert } from "lucide-react";
import { DataTable, UntilTier } from "../../../components/templates/data-table";
import { FormSection } from "../../../components/templates/form-page";
import { ItemCell } from "../../../components/templates/person";
import { Row, RowList } from "../../../components/templates/templates";
import { buttonVariants } from "../../../components/ui/button";
import { CopyText } from "../../../components/ui/copy-text";
import { SecondTrack } from "../../../components/templates/own-tabs";
import { EmptyState, LoadingList, PermissionState } from "../../../components/ui/states";
import { StatusBadge } from "../../../components/ui/status-badge";
import { checklist, checkTreatment, type SiteAdminView } from "../../../modules/public-site";
import { CHANNEL_LABEL, LINK_CHANNELS } from "../../../modules/crm/sources/labels";
import { channelLink } from "../../(public)/[slug]/booking/model";
import { loadSitus } from "./data";
import { when } from "./dokter/labels";
import { PublishControls, SiteSettingsForm } from "./forms";
import { SitusFrame, type SitusOk, TITLE } from "./frame";
import { type Blocker, blockers, offline, TEXT_STATE, type TextState, textState } from "./labels";
import { SiteMediaForms } from "./media-form";
import { PromoRules } from "../../../components/templates/promo-rules";

export const metadata: Metadata = { title: "Situs Klinik" };

type SP = Record<string, string | string[] | undefined>;

async function Body({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const d = await loadSitus();
  if (d.kind === "redirect") redirect(d.to);
  if (d.kind === "forbidden") return <PermissionState title={TITLE} object={TITLE} page="/situs" role={d.role} />;
  const part = sp.bagian === "penerbitan" ? "penerbitan" : sp.bagian === "perawatan" || !d.canEdit ? "perawatan" : "identitas";
  return (
    <SitusFrame d={d} part={part} body={part === "perawatan" ? "fill" : undefined} side={part === "identitas" ? <Media d={d} /> : part === "penerbitan" ? <Checks d={d} /> : undefined}>
      {part === "identitas" ? <SiteSettingsForm ctx={d.ctx} site={d.view.site} suggestedSlug={d.view.suggestedSlug} counselGateOpen={d.view.counselGateOpen} />
        : part === "perawatan" ? <Treatments d={d} status={sp.status} /> : <Publishing d={d} />}
    </SitusFrame>
  );
}

// Beside the identity form from t5, under it before. HYG-AUDIT-10: an upload needs the stored site.
function Media({ d: { ctx, view } }: { d: SitusOk }) {
  return view.site ? <SiteMediaForms ctx={ctx} heroPhoto={Boolean(view.site.heroPhoto)} logo={Boolean(view.site.logo)} />
    : <FormSection title="Foto Utama & Logo" description="Bisa diunggah setelah identitas situs disimpan.">{null}</FormSection>;
}

function Treatments({ d: { view, canEdit }, status }: { d: SitusOk; status: SP[string] }) {
  if (view.services.length === 0) return <EmptyState message="Belum ada layanan aktif di katalog." />;
  const rows = view.services.map((s) => ({ ...s, text: textState(s) }));
  const chosen = typeof status === "string" && Object.hasOwn(TEXT_STATE, status) ? (status as TextState) : undefined;
  const shown = chosen ? rows.filter((r) => r.text === chosen) : rows;
  const base = "/situs?bagian=perawatan";
  const states = (Object.keys(TEXT_STATE) as TextState[])
    .map((k) => ({ label: TEXT_STATE[k].label, href: `${base}&status=${k}`, active: chosen === k, count: rows.filter((r) => r.text === k).length }))
    .filter((x) => x.count > 0 || x.active);
  return (
    <FormSection title="Perawatan" description={`${rows.length} perawatan. Pilih satu untuk ${canEdit ? "mengisi" : "meninjau"} teksnya di situs.`} stacked>
      {(states.length > 1 || chosen) && (
        <SecondTrack label="Status teks" short="Status" items={[{ label: "Semua", href: base, active: !chosen, count: rows.length }, ...states]} />
      )}
      {shown.length === 0 ? <EmptyState message="Tidak ada perawatan dengan status ini." /> : (
        // A table where the box is wide enough, else one short row per treatment (a card each would make a long phone page).
        <div className="@container min-w-0">
          <div className="hidden min-w-0 @min-[32em]:block">
            <DataTable caption="Perawatan di situs" from="32em" rows={shown} rowKey={(r) => r.itemId} columns={[
              { id: "nama", label: "Perawatan", fill: true, cell: (r) => <ItemCell name={r.name} code={<UntilTier at="t4">{r.code}</UntilTier>} href={`/situs/perawatan/${r.itemId}`} /> },
              { id: "kode", label: "Kode", at: "t4", cell: (r) => r.code },
              { id: "tampil", label: "Tampil di situs", cell: (r) => (r.webField?.published ? "Ya" : "Tidak"), off: (r) => !r.webField?.published },
              { id: "teks", label: "Status teks", cell: (r) => <StatusBadge tone={TEXT_STATE[r.text].tone}>{TEXT_STATE[r.text].label}</StatusBadge> },
            ]} />
          </div>
          <div className="@min-[32em]:hidden">
            <RowList label="Perawatan di situs">
              {shown.map((r) => (
                <Row key={r.itemId} href={`/situs/perawatan/${r.itemId}`} title={r.name} subtitle={r.webField?.published ? "Tampil di situs" : "Tidak tampil di situs"}
                  trailing={<StatusBadge tone={TEXT_STATE[r.text].tone}>{TEXT_STATE[r.text].label}</StatusBadge>} />
              ))}
            </RowList>
          </div>
        </div>
      )}
    </FormSection>
  );
}

function BlockerNotice({ items, live }: { items: Blocker[]; live: boolean }) {
  return (
    <section role="status" aria-label="Yang masih menghalangi penerbitan" className="flex min-w-0 items-start gap-3 rounded-[var(--radius-group)] border border-warning/25 bg-warning-soft/40 p-4">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <div className="grid min-w-0 flex-1 gap-1 text-sm">
        <p className="m-0 font-medium text-foreground">{live ? "Situs sedang tidak bisa dibuka calon pasien" : "Situs belum bisa diterbitkan"}</p>
        <ul className="m-0 grid min-w-0 list-none divide-y divide-warning/20 p-0">
          {items.map((b) => (
            <li key={b.text} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 last:pb-0">
              <span className="min-w-0 flex-[1_1_16rem] text-foreground [overflow-wrap:anywhere]">{b.text}</span>
              {b.href && b.link ? <Link href={b.href} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "no-underline")}>{b.link}</Link> : <span className="min-w-0 text-[var(--label-2)]">{b.who}</span>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// F2-08 (a): the four-row compliance checklist (CHECKLIST / checklist(), rules.ts) over the treatments marked for the public site. It lints
// the saved copy only; publishPublicSite still rebuilds and lints the locked facts server-side (DEC-128), so it informs and never decides.
function checksOf(view: SiteAdminView) {
  const marked = view.services.filter((s) => s.webField?.published);
  return {
    marked: marked.length,
    checks: checklist(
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
    ),
  };
}

function Publishing({ d: { ctx, view, role, canEdit } }: { d: SitusOk }) {
  const blocked = blockers(view, role);
  return (
    <>
      {blocked.length > 0 && <BlockerNotice items={blocked} live={view.site?.state === "published"} />}
      {canEdit && (
        <PublishControls ctx={ctx} state={view.site?.state ?? "draft"} slug={view.site?.slug ?? null} blocked={blocked.length > 0} offline={offline(view)}
          last={view.recentVersions[0] ? when(view.recentVersions[0].publishedAt) : null} />
      )}
      {canEdit && <ChannelLinks slug={view.site?.state === "published" && !offline(view) ? view.site.slug : null} />}
    </>
  );
}

// One booking link per channel (x-b-growth): a patient who books through it is counted under that source in Laporan Atribusi. The link holds the channel only.
function ChannelLinks({ slug }: { slug: string | null }) {
  const host = process.env.BOOKING_HOST?.trim();
  return (
    <FormSection title="Tautan booking per saluran" description="Pasang di profil atau iklan saluran itu. Pasien baru dari tautan ini terhitung sendiri di Laporan Atribusi.">
      {!slug || !host ? <p className="m-0 text-sm text-muted-foreground">{slug ? "Alamat situs klinik belum dipasang. Hubungi KlinikMu." : "Tautan muncul setelah situs terbit dan bisa dibuka calon pasien."}</p> : (
        <ul aria-label="Tautan booking per saluran" className="m-0 grid min-w-0 list-none divide-y divide-border p-0">
          {LINK_CHANNELS.map((c) => (
            <li key={c} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
              <span className="grid min-w-0 flex-[1_1_16rem] gap-0.5 text-sm">
                <span className="font-medium">{CHANNEL_LABEL[c]}</span>
                <span className="text-muted-foreground [overflow-wrap:anywhere]">{channelLink(host, slug, c)}</span>
              </span>
              <CopyText text={channelLink(host, slug, c)} name={`Tautan ${CHANNEL_LABEL[c]}`} label="Salin Tautan" size="sm" />
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  );
}

// Beside the publishing card from t5, under it before.
function Checks({ d: { view } }: { d: SitusOk }) {
  const { marked, checks } = checksOf(view);
  return (
    <FormSection title="Ceklis kepatuhan" description={marked === 0
      ? "Belum ada yang diperiksa, karena belum ada perawatan yang ditandai tampil di situs."
      : `Dari teks tersimpan ${marked} perawatan yang ditandai tampil di situs, menurut Permenkes 1787/2010. Diperiksa lagi saat diterbitkan.`}>
      {marked > 0 && (
        <ul aria-label="Ceklis kepatuhan" className="m-0 grid min-w-0 list-none divide-y divide-border">
          {checks.map((c) => (
            <li key={c.id} className="grid min-w-0 gap-1 py-3 first:pt-0 last:pb-0">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{c.label}</span>
                <StatusBadge tone={c.pass ? "success" : "danger"}>{c.pass ? "Lolos" : "Belum lolos"}</StatusBadge>
              </div>
              {c.failing.length > 0 && (
                <ul className="m-0 grid list-disc gap-0.5 pl-5 text-xs text-muted-foreground">
                  {c.failing.map((f, i) => <li key={i} className="[overflow-wrap:anywhere]">{f}</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <PromoRules />
    </FormSection>
  );
}

export default function SitusPage({ searchParams }: { searchParams: Promise<SP> }) {
  return (
    <main className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Suspense fallback={<LoadingList rows={5} />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
