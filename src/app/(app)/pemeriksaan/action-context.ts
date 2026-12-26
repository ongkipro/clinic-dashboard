// The frame of the allergy and hand-over actions (P20): the form's rendered context, its idempotency key and the answer's count. A known refusal
// rotates the key; an unknown outcome and a refusal before the database call keep it (kasir/retry.ts).
import "server-only";
import type pg from "pg";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { unsure } from "../../../lib/unsure";
import { SESSION_LOCKED, STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { redirect } from "next/navigation";
import { nAfter } from "../kasir/retry";

export type Answer = { error?: string; ok?: string; n?: number };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const text = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
export const refuse = (p: Answer, error: string): Answer => ({ error, n: p.n ?? 0 });

/** `before`: asked after the session, the lock and the rendered context hold (a second factor: its code is used once); its text refuses. */
export async function act(p: Answer, f: FormData, ok: (r: unknown) => string, copy: Record<string, string>, fn: (db: pg.PoolClient, key: string) => Promise<unknown>, before?: () => Promise<string | null>): Promise<Answer> {
  const key = text(f, "key");
  if (!UUID.test(key)) return { error: "Muat ulang halaman, lalu coba lagi.", n: (p.n ?? 0) + 1 };
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc.to === "/terkunci" ? refuse(p, SESSION_LOCKED) : redirect(rc.to);
  if (rc.kind === "blocked") return refuse(p, copy.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return refuse(p, STALE_CONTEXT);
  const no = before ? await before() : null;
  if (no) return refuse(p, no);
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
    return { ok: ok(r), n: (p.n ?? 0) + 1 };
  } catch (e) {
    return { error: said(e, copy), n: nAfter(p, e) };
  }
}
function said(e: unknown, copy: Record<string, string>): string {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const reason = (e as { reason?: string }).reason ?? "";
    return copy[reason] ?? copy[e.code] ?? "Permintaan ini tidak dapat diproses. Muat ulang halaman.";
  }
  return unsure("pemeriksaan", e);
}
