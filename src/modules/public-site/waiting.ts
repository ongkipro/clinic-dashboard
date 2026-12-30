// Compares a saved public site preview against the live published snapshot to report which editorial sections have unpublished changes.
// Pure: no database; ignores live-only fields (accent, doctors, closures) and metadata (slug, builtAt).
import type { PublicSiteDto } from "./snapshot";

function canon(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.map(canon);
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const val = canon((v as Record<string, unknown>)[k]);
      if (val !== null) out[k] = val;
    }
    return out;
  }
  return v;
}

const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const bySlug = <T extends { slug: string }>(xs: readonly T[]) => [...xs].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

const identityOf = (d: PublicSiteDto) => ({
  brand: d.brand,
  oneLine: d.oneLine,
  logo: d.logo ?? null,
  heroPhoto: d.heroPhoto,
  sections: d.sections,
});

const branchesOf = (d: PublicSiteDto) =>
  bySlug(d.branches).map((b) => {
    const rest: Record<string, unknown> = { ...b };
    delete rest.closures;
    return rest;
  });

const treatmentsOf = (d: PublicSiteDto) =>
  bySlug(d.treatments).map((t) => ({
    ...t,
    branchSlugs: [...t.branchSlugs].sort(),
    branchTariffs: [...t.branchTariffs].sort((a, b) => (a.branchSlug < b.branchSlug ? -1 : a.branchSlug > b.branchSlug ? 1 : 0)),
  }));

/** `left`: the treatments that previewPublicSite leaves out (they wait for a review or hold a forbidden word); on a hidden Perawatan page they change nothing. */
export function waitingParts(saved: PublicSiteDto, live: PublicSiteDto, left: readonly string[] = []): string[] {
  const parts: string[] = [];
  if (!same(identityOf(saved), identityOf(live))) parts.push("Identitas");
  if (!same(branchesOf(saved), branchesOf(live))) parts.push("Data Cabang");
  if ((left.length > 0 && saved.sections.treatments) || !same(treatmentsOf(saved), treatmentsOf(live))) parts.push("Perawatan");
  if (!same(saved.legalPages, live.legalPages)) parts.push("Kebijakan");
  return parts;
}
