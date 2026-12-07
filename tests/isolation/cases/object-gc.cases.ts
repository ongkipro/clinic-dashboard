// DEL-2 cross-tenant negative case for job:workers/object-gc (HYG-AUDIT-78, migration 0183).
// Each run seeds tenant B's old orphan object (no row names its sha256) in an in-memory bucket.
// - Negative (tenant A bound): runObjectGc on connections bound to A cannot run the reference check (object_gc_unreferenced is
//   unbound-only, 42501), so B's object stays and nothing is deleted.
// - Positive (unbound worker pool, as the worker runs): B's orphan older than 24 h is deleted.
import { randomBytes } from "node:crypto";
import type pg from "pg";
import type { ObjectStore } from "../../../src/lib/object-store/client";
import { resetObjectGcForTests, runObjectGc } from "../../../src/workers/object-gc";
import { defineCases, type EffectResult, type IsolationEnv } from "../case";

function bucket() {
  const objects = new Map<string, Date>();
  const os: ObjectStore = {
    async put() {},
    async get() { return null; },
    async head() { return null; },
    async delete(k) { objects.delete(k); },
    async list(prefix) {
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      return { objects: keys.map((key) => ({ key, lastModified: objects.get(key)! })), next: null };
    },
  };
  return { os, objects };
}

// A pool whose connections carry tenant A's context for the whole session (the shape a tenant request path would have).
function boundPool(app: pg.Pool, tenantId: string): pg.Pool {
  return {
    async connect() {
      const c = await app.connect();
      await c.query(`select set_config('app.tenant_id', $1, false), set_config('app.allowed_branch_ids', '*', false)`, [tenantId]);
      const release = c.release.bind(c);
      c.release = ((err?: Error | boolean) => {
        void c.query(`select set_config('app.tenant_id', '', false), set_config('app.allowed_branch_ids', '', false)`).finally(() => release(err));
      }) as typeof c.release;
      return c;
    },
  } as unknown as pg.Pool;
}

const marker = (env: IsolationEnv) => `OBJ-GC-${env.victim.tenantId.replace(/-/g, "").slice(-10).toUpperCase()}`;

export default defineCases({
  kind: "job",
  id: "workers/object-gc",
  marker,
  async run(env): Promise<EffectResult> {
    const { os, objects } = bucket();
    const key = `tenants/${env.victim.tenantId}/clinical-media/${randomBytes(32).toString("hex")}`;
    objects.set(key, new Date(Date.now() - 2 * 86_400_000));
    resetObjectGcForTests();
    const own = env.actor.tenantId === env.victim.tenantId;
    const errors = console.error;
    console.error = () => {}; // the negative run logs its refusal code (counts only)
    try {
      const r = await runObjectGc(own ? env.app : boundPool(env.app, env.actor.tenantId), { objects: { os, ring: { current: 1, keys: new Map() } } });
      const gone = !objects.has(key);
      if (own) return { attempts: { gc: gone && r.deleted === 1 ? "done" : "ERR_NOT_DELETED" }, body: { deleted: r.deleted, marker: gone ? marker(env) : null } };
      return { attempts: { gc: gone ? "done" : r.code === "reference_check_forbidden" ? "ERR_FORBIDDEN" : "refused" }, body: { deleted: r.deleted, code: r.code } };
    } finally {
      console.error = errors;
      resetObjectGcForTests();
    }
  },
});
