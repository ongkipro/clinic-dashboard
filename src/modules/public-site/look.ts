// The look of the clinic's public site (0430, CLINIC-SITE.md 4.1): mood, cover, order, colour. Live at once, without a publication.
// Every reader goes through normalizeLook: a value this version does not know falls back to the default, and a colour nobody can read is darkened.
import type { Pool, PoolClient } from "pg";
import { COVERS, type Mood, MOODS, SECTIONS, type SectionId } from "../../site-designs/_contract";
import { readableAccent } from "../../styles/tokens";

type Db = Pick<Pool, "query"> | Pick<PoolClient, "query">;
export type SiteLook = { mood: Mood; cover: (typeof COVERS)[number]; order: SectionId[]; steps: boolean; accent: string; heroSmall: string | null };
export type RawLook = Partial<Record<keyof SiteLook, unknown>> | null | undefined;

const SMALL = /^\/media\/public\/[a-z0-9-]+\/[a-f0-9]{64}\.(?:jpg|jpeg|png|webp)$/;
const among = <T extends string>(list: readonly T[], v: unknown, other: T): T => (list.includes(v as T) ? (v as T) : other);

/** Known sections in the order given, each once; one that is missing follows at the end. */
export function sectionOrder(v: unknown): SectionId[] {
  const given = Array.isArray(v) ? v.filter((x): x is SectionId => SECTIONS.includes(x as SectionId)) : [];
  return [...new Set([...given, ...SECTIONS])];
}

export function normalizeLook(raw: RawLook, accent?: string | null): SiteLook {
  return {
    mood: among(MOODS, raw?.mood, "tenang"),
    cover: among(COVERS, raw?.cover, "foto"),
    order: sectionOrder(raw?.order),
    steps: raw?.steps !== false,
    accent: readableAccent(typeof raw?.accent === "string" ? raw.accent : accent).accent,
    heroSmall: typeof raw?.heroSmall === "string" && SMALL.test(raw.heroSmall) ? raw.heroSmall : null,
  };
}

export type SiteLookForm = { mood: Mood; cover: SiteLook["cover"]; order: SectionId[]; steps: boolean; licence: boolean; accent: string | null; rev: number; heroPhoto: string | null; heroSmall: string | null; licences: boolean };

/** What the form Tampilan holds; null before Identitas is saved. `licences`: a branch has a licence number to show. */
export async function getSiteLook(db: Db): Promise<SiteLookForm | null> {
  const r = (await db.query<{ r: SiteLookForm | null }>(`SELECT public.site_look_view() AS r`)).rows[0].r;
  return r && { ...r, mood: among(MOODS, r.mood, "tenang"), cover: among(COVERS, r.cover, "foto"), order: sectionOrder(r.order) };
}

/** Raises ERR_CONFLICT when somebody saved another look since `rev` was read. */
export async function saveSiteLook(db: Db, v: Pick<SiteLookForm, "mood" | "cover" | "order" | "steps" | "licence" | "accent" | "rev">): Promise<number> {
  return (await db.query<{ rev: number }>(`SELECT public.site_save_look($1, $2, $3::text[], $4, $5, $6, $7) AS rev`, [v.mood, v.cover, v.order, v.steps, v.licence, v.accent, v.rev])).rows[0].rev;
}
