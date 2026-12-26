// Own domains of a clinic, database side (0426). Clinic functions run in the bound transaction of the caller; the worker's two run outside a clinic; the
// console's name their caller by the console session.
import type pg from "pg";
import { call, type ConsoleCall } from "../../vendor/tenants/tenants";
import type { DomainReason, DomainShape, DomainState } from "./rules";

type Db = Pick<pg.Pool, "query"> | Pick<pg.PoolClient, "query">;

export type DomainRow = {
  id: string; name: string; domain: string; state: DomainState; reason: DomainReason | null; main: boolean; wanted: boolean; proof: string; proven: boolean; was_active: boolean;
  since: string; deadline: string | null; created_at: string; asked_at: string | null; removed_at: string | null;
};
export type DomainView = { slug: string | null; published_once: boolean; rows: DomainRow[] };
const one = async <T>(db: Db, sql: string, args: unknown[] = []) => (await db.query<{ r: T }>(sql, args)).rows[0].r;

export const domainView = (db: Db) => one<DomainView>(db, `select public.site_domain_view() as r`);
export type SlugAnswer = "free" | "taken" | "reserved" | "invalid";
export const checkSlug = (db: Db, slug: string) => one<SlugAnswer>(db, `select public.site_slug_check($1) as r`, [slug]);
export const setSlug = (db: Db, slug: string) => one<null>(db, `select public.site_slug_set($1)::text as r`, [slug]);
export const addDomain = (db: Db, domain: string, shape: DomainShape, main: boolean) => one<{ ids: string[] }>(db, `select public.site_domain_add($1, $2, $3) as r`, [domain, shape, main]);
export const checkDomainNow = (db: Db, id: string) => one<null>(db, `select public.site_domain_check_now($1)::text as r`, [id]);
export const setMainDomain = (db: Db, id: string | null) => one<"sub" | "now" | "later">(db, `select public.site_domain_set_main($1) as r`, [id]);
export const removeDomain = (db: Db, id: string) => one<null>(db, `select public.site_domain_remove($1)::text as r`, [id]);

export type DueDomain = { id: string; name: string; domain: string; state: DomainState; proof: string; provider_id: string | null; provider_due: boolean; asked: boolean; restart: boolean };
export const dueDomains = (db: Db, limit: number) => one<DueDomain[]>(db, `select public.site_domain_due($1) as r`, [limit]);
export const observeDomain = (db: Db, id: string, facts: object) => one<string>(db, `select public.site_domain_observe($1, $2::jsonb) as r`, [id, JSON.stringify(facts)]);

export type ConsoleDomain = {
  id: string; tenant_id: string; clinic: string | null; name: string; domain: string; state: DomainState; reason: DomainReason | null; main: boolean; was_active: boolean; since: string;
  deadline: string | null; created_at: string; next_check: string | null; probe_ok_at: string | null; provider: string | null; ssl: string | null; provider_error: string | null; slot: number | null;
  turnstile_ok: boolean; hand_scope: "all" | "turnstile" | null; hand_by: string | null; hand_at: string | null; hand_ok_by: string | null; hand_ok_at: string | null; mine: boolean | null;
  step: "record" | "confirm" | "look" | "clean" | null; stop_note: string | null;
};
export const consoleDomains = (db: pg.Pool, c: ConsoleCall) =>
  call<{ rows: ConsoleDomain[]; slots: number; names: number }>(db, `select vendor_console_domain_list($1, $2) as r`, [c.token, c.ip]);
export const CONSOLE_STEPS = ["record", "confirm", "undo", "retry", "clean", "stop"] as const;
export type ConsoleStep = (typeof CONSOLE_STEPS)[number];
export const consoleDomainStep = (db: pg.Pool, c: ConsoleCall, id: string | null, step: ConsoleStep, scope: "all" | "turnstile" | null, reason: string | null) =>
  call<object>(db, `select vendor_console_domain_step($1, $2, $3, $4, $5, $6) as r`, [c.token, c.ip, id, step, scope, reason], { object: id });
