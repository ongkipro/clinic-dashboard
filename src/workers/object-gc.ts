// Orphan-object GC (HYG-AUDIT-78, migration 0183). DEL-2 auto-discovered `job` surface (`src/workers/**`).
// An upload registers its row, writes the object, then commits; a transaction that rolls back after the write leaves an encrypted
// object no row names. This maintenance job lists tenants/ (clinical-media and public-media keys only; exports live under exports/
// and belong to the export expiry job), keeps every object younger than 24 h, asks object_gc_unreferenced (0183) which of the
// older keys no row of their tenant references, deletes those while its transaction holds their upload locks, then commits.
// Bounded per run (pages, deletes, wall clock); idempotent (a repeated delete of a missing key succeeds; a cut-short page is listed
// again next run); never throws, so it never fails the maintenance tick. Logged: counts and one error code; never a key or tenant.
import type pg from "pg";
import { configuredObjects, type ConfiguredObjects } from "../lib/object-store";
import { type ListPage, ObjectStoreError } from "../lib/object-store/client";

export type ObjectGcBounds = {
  minAgeMs: number; // objects younger than this are never touched (floored at 24 h whatever is passed)
  maxDeletes: number; // delete attempts per run
  maxPages: number; // ListObjectsV2 pages per run
  pageSize: number; // keys per page (S3 max-keys, at most 1000)
  budgetMs: number; // wall clock per run
  callTimeoutMs: number; // per S3 call, one attempt
  backoffMs: number; // after any failure, later runs skip until this has passed
  abandonedDeleteHoldMs: number; // after a timed-out or network-failed delete, keep the upload locks this long before committing
  now?: () => number;
};
export const OBJECT_GC_MIN_AGE_MS = 24 * 60 * 60_000;
export const OBJECT_GC_BOUNDS: ObjectGcBounds = {
  minAgeMs: OBJECT_GC_MIN_AGE_MS, maxDeletes: 500, maxPages: 5, pageSize: 1000, budgetMs: 20_000, callTimeoutMs: 5_000, backoffMs: 30 * 60_000,
  abandonedDeleteHoldMs: 10_000,
};
export type ObjectGcResult = { listed: number; candidates: number; deleted: number; skipped: boolean; code: string | null };

const PREFIX = "tenants/";
const MEDIA_KEY = /^tenants\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(clinical-media|public-media)\/[0-9a-f]{64}$/;
// lazy: the listing cursor and back-off live in this process; a worker restart starts the sweep again from the first key (harmless,
// only slower on a very large bucket). Upgrade = keep the continuation token in a platform table.
let cursor: string | null = null;
let backoffUntil = 0;
// Tests only.
export function resetObjectGcForTests(): void {
  cursor = null;
  backoffUntil = 0;
}

class DeadlineError extends Error {}
function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new DeadlineError()), Math.max(1, ms)); })]).finally(() => clearTimeout(t));
}
const codeOf = (e: unknown, stage: string) =>
  e instanceof DeadlineError ? `${stage}_timeout` : e instanceof ObjectStoreError ? `${stage}_${e.status ?? "network"}` : `${stage}_failed`;

export async function runObjectGc(pool: pg.Pool, opts: { objects?: ConfiguredObjects | null; bounds?: Partial<ObjectGcBounds> } = {}): Promise<ObjectGcResult> {
  const res: ObjectGcResult = { listed: 0, candidates: 0, deleted: 0, skipped: false, code: null };
  let objects: ConfiguredObjects | null;
  try {
    objects = opts.objects === undefined ? configuredObjects() : opts.objects;
  } catch (e) {
    res.code = codeOf(e, "config");
    objects = null;
  }
  if (!objects) return res;
  const b = { ...OBJECT_GC_BOUNDS, ...opts.bounds };
  const minAgeMs = Math.max(OBJECT_GC_MIN_AGE_MS, b.minAgeMs);
  const now = b.now ?? Date.now;
  const start = now();
  if (start < backoffUntil) return { ...res, skipped: true };
  const left = () => b.budgetMs - (now() - start);
  let attempts = 0;

  try {
    for (let page = 0; page < b.maxPages && left() > 0 && attempts < b.maxDeletes; page++) {
      let p: ListPage;
      try {
        const timeoutMs = Math.min(b.callTimeoutMs, left());
        p = await withDeadline(objects.os.list(PREFIX, { token: cursor, maxKeys: b.pageSize, timeoutMs, attempts: 1 }), timeoutMs + 250);
      } catch (e) {
        res.code = codeOf(e, "list");
        cursor = null; // a refused or stale token: the next sweep starts from the first key
        break;
      }
      res.listed += p.objects.length;
      const cutoff = now() - minAgeMs;
      const old = p.objects.filter((o) => MEDIA_KEY.test(o.key) && o.lastModified.getTime() <= cutoff).map((o) => o.key);
      let complete = true;
      if (old.length > 0) {
        const client = await pool.connect();
        let broken: Error | undefined;
        try {
          await client.query("begin");
          let unref: string[];
          try {
            unref = (await client.query<{ k: string }>(`select k from public.object_gc_unreferenced($1::text[]) as k`, [old])).rows.map((r) => r.k);
          } catch (e) {
            res.code = (e as { code?: string })?.code === "42501" ? "reference_check_forbidden" : "reference_check_failed";
            await client.query("rollback").catch((rb: Error) => { broken = rb; });
            break; // never delete without an answer from the database
          }
          // The function returns only keys it was given; anything else is a bug: delete nothing.
          if (unref.some((k) => !old.includes(k))) {
            res.code = "reference_check_mismatch";
            await client.query("rollback").catch((rb: Error) => { broken = rb; });
            break;
          }
          res.candidates += unref.length;
          let inFlight = false; // a delete that timed out or lost its connection may still reach the bucket
          for (const k of unref) {
            if (attempts >= b.maxDeletes || left() <= 0) {
              complete = false;
              break;
            }
            attempts++;
            try {
              const timeoutMs = Math.min(b.callTimeoutMs, left());
              await withDeadline(objects.os.delete(k, { timeoutMs, attempts: 1 }), timeoutMs + 250);
              res.deleted++;
            } catch (e) {
              res.code = codeOf(e, "delete"); // a refusal for one key (e.g. no DeleteObject permission) is a refusal for all
              inFlight = e instanceof DeadlineError || (e instanceof ObjectStoreError && e.status === null);
              complete = false;
              break;
            }
          }
          // Commit releases the upload locks only after every delete above has returned. An abandoned delete may still be applied by
          // the server: hold the locks a while longer, so a re-upload of the same bytes cannot land before a late DELETE.
          if (inFlight) await new Promise((r) => setTimeout(r, b.abandonedDeleteHoldMs));
          await client.query("commit").catch((e: Error) => { broken = e; res.code ??= "commit_failed"; });
        } finally {
          client.release(broken);
        }
        if (res.code) break;
      }
      if (!complete) break; // cut short by the cap or the budget: list this page again next run
      cursor = p.next;
      if (cursor === null) break; // end of the bucket: the next run starts a new sweep
    }
  } catch (e) {
    res.code ??= codeOf(e, "gc");
  }
  if (res.code) {
    backoffUntil = now() + b.backoffMs;
    console.error("worker: object gc stopped", { job: "objects.gc", code: res.code, deleted: res.deleted, listed: res.listed });
  } else if (res.deleted > 0) {
    console.log(JSON.stringify({ event: "worker_object_gc", deleted: res.deleted, listed: res.listed }));
  }
  return res;
}
