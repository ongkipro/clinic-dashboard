// What the camera test received. Kept in the memory of the server alone: no database, no photo store, nothing beside a patient's record. Each photo is
// its sender's, gone after two hours or a restart; the oldest gives way when a person or the whole test holds too much.
import { createHash } from "node:crypto";

export const PER_PERSON = 40;
export const HOURS = 2;
const TOTAL = 64 * 1024 * 1024;

export type Photo = { id: string; at: number; bytes: Buffer; contentType: string; width: number; height: number; sha256: string; arrivals: number };
export type Owner = { tenantId: string; staffId: string };

// On globalThis as the pools (db/rls/share.ts): the built server holds this module once for the page and once for the route, and both must see the same photos.
const HOLDER = Symbol.for("clinic.camera-test");
const held = ((globalThis as { [HOLDER]?: Map<string, Photo> })[HOLDER] ??= new Map()); // in order of arrival

const shelf = (o: Owner) => `${o.tenantId}/${o.staffId}/`;
const sweep = (now: number) => held.forEach((p, k) => { if (now - p.at > HOURS * 3_600_000) held.delete(k); });

/** Keeps a photo once under the number its sender gave it. `again`: the same photo arrived before; `other`: that number already names another photo. */
export function keep(o: Owner, p: Pick<Photo, "id" | "bytes" | "contentType" | "width" | "height">, now = Date.now()): { outcome: "new" | "again"; photo: Photo } | { outcome: "other" } {
  sweep(now);
  const key = shelf(o) + p.id;
  const sha256 = createHash("sha256").update(p.bytes).digest("hex");
  const before = held.get(key);
  if (before) {
    if (before.sha256 !== sha256) return { outcome: "other" };
    before.arrivals += 1;
    return { outcome: "again", photo: before };
  }
  const photo: Photo = { ...p, at: now, sha256, arrivals: 1 };
  held.set(key, photo);
  const mine = [...held.keys()].filter((k) => k.startsWith(shelf(o)));
  for (const k of mine.slice(0, -PER_PERSON)) held.delete(k);
  let total = 0;
  for (const x of held.values()) total += x.bytes.length;
  for (const [k, x] of held) {
    if (total <= TOTAL) break;
    held.delete(k);
    total -= x.bytes.length;
  }
  return { outcome: "new", photo };
}

export function one(o: Owner, id: string, now = Date.now()): Photo | undefined {
  sweep(now);
  return held.get(shelf(o) + id);
}

/** The person's own photos, the newest first. */
export function mine(o: Owner, now = Date.now()): Photo[] {
  sweep(now);
  return [...held].filter(([k]) => k.startsWith(shelf(o))).map(([, p]) => p).reverse();
}
