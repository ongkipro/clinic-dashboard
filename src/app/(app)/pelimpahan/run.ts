// One write of the pages Pelimpahan Tindakan and Surat Kompetensi and of the device line in Ruang Tindakan (0231): the rendered context is checked first
// (HYG-009 B2-1), the form's key is kept until an answer is known (HYG-AUDIT-95), and the database decides authority.
import "server-only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { PoolClient } from "pg";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { nAfter } from "../kasir/retry";

export type PaperState = { error?: string; ok?: string; n?: number };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
export const stay = (p: PaperState, error: string): PaperState => ({ error, n: p.n ?? 0 });

const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat menyimpan perubahan ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat menyimpan perubahan.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
};

export async function runPaper(p: PaperState, f: FormData, ok: string, o: { path: string; reasons?: Record<string, string> }, fn: (db: PoolClient, key: string, branch: string) => Promise<unknown>): Promise<PaperState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_INVALID_INPUT, n: (p.n ?? 0) + 1 };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  try {
    const c = rc.active.context;
    await withTenantContext(await appPool(), c, (db) => fn(db, key, c.activeBranchId ?? ""));
  } catch (e) {
    let error = "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
    if (e instanceof GoLiveBlockedError) error = "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
    else if (e instanceof CommandError) error = o.reasons?.[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
    else console.error("papers: action failed", { path: o.path, error: e instanceof Error ? e.name : "unknown" });
    return { error, n: nAfter(p, e) };
  }
  revalidatePath(o.path, o.path.includes("[") ? "page" : undefined);
  return { ok, n: (p.n ?? 0) + 1 };
}
