// ExportStore port (T-122 D5a + Finding #7): abstracts archive file byte persistence behind a single
// guarded port. The pilot adapter keeps the bytes in PostgreSQL bytea via SECURITY DEFINER functions; the
// S3-compatible adapter (HYG-AUDIT-53, migration 0168) is chosen by configuration (OBJECT_STORE_*, ARCH-9) and keeps
// only the fenced file row in the database, the bytes encrypted in the bucket under
// exports/tenants/<tenant>/<export>/g<generation>/<path> (TEN-4: the tenant is still in every key). Exports sit under their own
// top-level prefix so the bucket's short noncurrent-version lifecycle rule can be scoped to `exports/` and never touches clinical
// media, which must stay recoverable (Permenkes 24/2022 Pasal 39: RME kept ≥ 25 years; RESEARCH-VALIDATION-W14).
import type pg from "pg";
import type { KekRing } from "../../lib/keys/envelope";
import { configuredObjects } from "../../lib/object-store";
import type { ObjectStore } from "../../lib/object-store/client";
import { openObject, sealObject } from "../../lib/object-store/crypt";
import { ExportRuleError, MAX_FILE_BYTES, sha256, type FileKind } from "./export";

export type PutExportFileInput = {
  exportId: string;
  generation: number;
  path: string;
  kind: FileKind;
  bytes: Uint8Array;
};
export type ExportFileRef = { tenantId: string; exportId: string; generation: number; path: string };

export interface ExportStore {
  readonly inDatabase: boolean; // true: all files of one export together stay under MAX_TOTAL_BYTES (export_finish, 0452)
  put(db: pg.ClientBase, input: PutExportFileInput): Promise<void>;
  // The bytes of a published file whose database row holds none (release, after export_release_load authorised it).
  get(ref: ExportFileRef): Promise<Uint8Array>;
}

export const exportObjectKey = (r: ExportFileRef) => `exports/tenants/${r.tenantId}/${r.exportId}/g${r.generation}/${r.path}`;

export const dbExportStore: ExportStore = {
  inDatabase: true,
  async put(db, input) {
    if (input.bytes.byteLength > MAX_FILE_BYTES) {
      throw new ExportRuleError("ERR_INVALID_INPUT", "export_file_too_large");
    }
    const digest = sha256(input.bytes);
    await db.query(`select public.export_put_file($1, $2, $3, $4, $5, $6)`, [
      input.exportId,
      input.generation,
      input.path,
      input.kind,
      digest,
      Buffer.from(input.bytes),
    ]);
  },
  async get() {
    throw new ExportRuleError("ERR_VERSION_CONFLICT", "export_bytes_missing");
  },
};

export function objectExportStore(os: ObjectStore, ring: KekRing): ExportStore {
  return {
    inDatabase: false,
    // The fenced row first: export_put_object checks the running generation and live lease and returns the tenant that names the key.
    // An upload that then fails fails the worker run (export_fail), and a crash leaves an unpublished generation: release reads only
    // the generation export_finish published, which happens after every upload returned.
    // Deletion: the export expiry job (runExportExpireBatch) deletes the objects of purged exports, every generation (0168 (5)).
    async put(db, input) {
      if (input.bytes.byteLength > MAX_FILE_BYTES) {
        throw new ExportRuleError("ERR_INVALID_INPUT", "export_file_too_large");
      }
      const r = await db.query(`select public.export_put_object($1, $2, $3, $4, $5, $6) as t`, [
        input.exportId,
        input.generation,
        input.path,
        input.kind,
        sha256(input.bytes),
        input.bytes.byteLength,
      ]);
      const key = exportObjectKey({ tenantId: r.rows[0].t as string, exportId: input.exportId, generation: input.generation, path: input.path });
      await os.put(key, sealObject(ring, key, Buffer.from(input.bytes)), "application/octet-stream");
    },
    // Missing, foreign or tampered objects refuse; the caller's manifest check re-verifies size and sha256.
    async get(ref) {
      const key = exportObjectKey(ref);
      const blob = await os.get(key, MAX_FILE_BYTES + 96); // the file ceiling plus the encryption header (crypt.ts)
      if (!blob) throw new ExportRuleError("ERR_VERSION_CONFLICT", "export_bytes_missing");
      try {
        return new Uint8Array(openObject(ring, key, blob));
      } catch {
        throw new ExportRuleError("ERR_VERSION_CONFLICT", "export_bytes_tampered");
      }
    },
  };
}

export function configuredExportStore(): ExportStore {
  const o = configuredObjects();
  return o ? objectExportStore(o.os, o.ring) : dbExportStore;
}
