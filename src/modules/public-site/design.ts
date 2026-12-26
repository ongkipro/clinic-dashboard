// Which design draws the public site of a clinic (drizzle/0429): the row the vendor switched on, while the flag site_custom_design is on. The site must open
// without this answer too, so a failed read gives the default.
import type pg from "pg";
import type { DesignChoice } from "../../site-designs/_render";

export async function siteDesign(db: Pick<pg.Pool, "query">, slug: string): Promise<DesignChoice> {
  try {
    return (await db.query<{ d: DesignChoice }>(`select public_site_design($1) as d`, [slug])).rows[0]?.d ?? null;
  } catch (e) {
    console.error("public-site/design: read failed", (e as { code?: string }).code ?? "unknown");
    return null;
  }
}

/** The vendor's preview drew this design without falling back: only then it may be switched on. */
export async function designOpened(db: Pick<pg.Pool, "query">, slug: string, d: { key: string; contract: number }): Promise<void> {
  await db.query(`select public_site_design_opened($1, $2, $3)`, [slug, d.key, d.contract]);
}

/** Situs > Tampilan, inside a bound clinic. */
export type CurrentDesign = { key: string; contract: number; since: string } | null;
export async function currentDesign(db: Pick<pg.ClientBase, "query">): Promise<CurrentDesign> {
  return (await db.query<{ d: CurrentDesign }>(`select site_design_current() as d`)).rows[0].d;
}
/** Owner only. False when the default was already in use. */
export async function backToDefault(db: Pick<pg.ClientBase, "query">): Promise<boolean> {
  return (await db.query<{ ok: boolean }>(`select site_design_back_to_default() as ok`)).rows[0].ok;
}
