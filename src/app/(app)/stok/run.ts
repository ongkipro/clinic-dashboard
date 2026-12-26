// The one way a small goods form runs its command (GF-5 and on): the key, the session, the page of an earlier role, the refusal in plain words. `n` turns with every known answer,
// so a retry after a lost connection sends the same key again.
import "server-only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { known } from "../kasir/retry";

export type GoodsState = { error?: string; ok?: string; n?: number; id?: string; fields?: Record<string, string> };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini.", ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.", ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.", ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_STOCK_INSUFFICIENT: "Stok yang layak pakai tidak cukup. Muat ulang halaman untuk melihat jumlahnya sekarang.", ERR_STOCK_UNFIT: "Batch ini kedaluwarsa, ditahan, atau ditarik.",
};
const next = (p: GoodsState, s: GoodsState): GoodsState => ({ ...s, n: (p.n ?? 0) + 1 });
/** Refused before the database: the key stays. */
export const stay = (p: GoodsState, error: string, field?: string): GoodsState => ({ error, n: p.n ?? 0, ...(field ? { fields: { [field]: error } } : {}) });
export async function goodsRun<T>(p: GoodsState, f: FormData, o: { ok: string | ((r: T) => string); where: string; /** the pages that show it, /stok when left out */ path?: string; reason?: Record<string, string>; id?: (r: T) => string }, fn: (db: Db, key: string) => Promise<T>): Promise<GoodsState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  let r: T;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    const error = e instanceof CommandError ? o.reason?.[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN : unsure(o.where, e);
    return known(e) ? next(p, { error }) : { ...p, error, ok: undefined, n: p.n ?? 0 };
  }
  revalidatePath(o.path ?? "/stok", "layout");
  return next(p, { ok: typeof o.ok === "string" ? o.ok : o.ok(r), ...(o.id ? { id: o.id(r) } : {}) });
}
