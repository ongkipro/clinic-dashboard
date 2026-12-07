// MediaStore (PR-32, ARCH-9): where the bytes of clinical media live, content-addressed by sha256 under the
// tenant's prefix (tenants/<tenant>/clinical-media/<sha256>, TEN-4). The database store is the pilot store
// (DEC-027 precedent); the S3-compatible store (HYG-AUDIT-53, migration 0168) is chosen by configuration
// (OBJECT_STORE_*, src/lib/object-store/config.ts) and encrypts every object before upload (crypt.ts). Both run
// inside the caller's tenant transaction: `put` needs an uploader context, `get` a token the caller has just redeemed.
import type pg from "pg";
import { CommandError } from "../../../lib/command";
import type { KekRing } from "../../../lib/keys/envelope";
import { configuredObjects } from "../../../lib/object-store";
import type { ObjectStore } from "../../../lib/object-store/client";
import { openObject, sealObject } from "../../../lib/object-store/crypt";

export interface MediaStore {
  put(db: pg.ClientBase, o: { sha256: string; contentType: string; bytes: Buffer }): Promise<{ objectKey: string }>;
  // `thumb`: the object is the photo's thumbnail (its key names the thumbnail's sha256); the DB store serves it by the token.
  get(db: pg.ClientBase, o: { tokenHash: string; objectKey: string; thumb?: boolean }): Promise<Buffer>;
}

export const dbMediaStore: MediaStore = {
  async put(db, o) {
    const r = await db.query(`select media_blob_put($1, $2, $3) as k`, [o.sha256, o.contentType, o.bytes]);
    return { objectKey: r.rows[0].k as string };
  },
  async get(db, o) {
    return (o.thumb
      ? await db.query(`select media_blob_get($1, true) as b`, [o.tokenHash])
      : await db.query(`select media_blob_get($1) as b`, [o.tokenHash])).rows[0].b as Buffer;
  },
};

export const mediaObjectKey = (tenantId: string, sha256: string) => `tenants/${tenantId}/clinical-media/${sha256}`;
const MEDIA_KEY = /^tenants\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/clinical-media\/[0-9a-f]{64}$/;
// The largest stored object: the 5 MiB media ceiling plus the encryption header (crypt.ts).
const MEDIA_OBJECT_MAX = 5_242_880 + 96;

// Reads and decrypts one media object; any missing, foreign or tampered object is a plain not-found (the caller re-checks the sha256).
export async function readMediaObject(os: ObjectStore, ring: KekRing, objectKey: string): Promise<Buffer> {
  const blob = await os.get(objectKey, MEDIA_OBJECT_MAX);
  if (!blob) throw new CommandError("ERR_NOT_FOUND");
  try {
    return openObject(ring, objectKey, blob);
  } catch {
    throw new CommandError("ERR_NOT_FOUND");
  }
}

export function objectMediaStore(os: ObjectStore, ring: KekRing): MediaStore {
  return {
    // Register first, inside the caller's transaction: media_object_put authorises the uploader (actor lock, role, capability) and
    // names the key from the actor's tenant, so a refused uploader never writes to the bucket. Then upload (content-addressed: a
    // retry or a second upload of the same bytes overwrites the same key); a failed upload rolls the registration back.
    // An object whose transaction rolls back after the upload (e.g. media_add refuses) stays unreferenced until the orphan GC
    // (src/workers/object-gc.ts, 0183) deletes it after 24 h; media_object_put's shared upload lock keeps the GC off an upload in flight.
    async put(db, o) {
      const key = (await db.query(`select media_object_put($1, $2, $3) as k`, [o.sha256, o.contentType, o.bytes.length])).rows[0].k as string;
      if (!MEDIA_KEY.test(key) || !key.endsWith(`/${o.sha256}`)) throw new CommandError("ERR_FORBIDDEN");
      await os.put(key, sealObject(ring, key, o.bytes));
      return { objectKey: key };
    },
    // The database authorises the redeemed token and says where the bytes are: a row still holding its bytes (stored before the
    // object store was configured) is served from the database; otherwise the object it names is fetched and decrypted.
    async get(db, o) {
      const r = (await db.query(`select content, object_key from media_blob_locate($1, $2)`, [o.tokenHash, !!o.thumb])).rows[0] as
        { content: Buffer | null; object_key: string };
      if (r.content) return r.content;
      if (r.object_key !== o.objectKey) throw new CommandError("ERR_NOT_FOUND");
      return readMediaObject(os, ring, r.object_key);
    },
  };
}

export function configuredMediaStore(): MediaStore {
  const o = configuredObjects();
  return o ? objectMediaStore(o.os, o.ring) : dbMediaStore;
}
