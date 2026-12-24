// One write of the package pages (Perpanjang, Sesi Salah Tercatat): the rendered context first, the form's own key, then the database decides.
// n moves the form to a fresh key after a known answer only (kasir/retry.ts); a refusal keeps what was typed (kasir/kept.ts).
import "server-only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { known } from "../retry";
import type { PaketState } from "./actions";
import { UUID } from "./data";

type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak dapat mencatat perubahan.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_PACKAGE_EXPIRED: "Paket sudah tidak berlaku. Muat ulang halaman.",
  ERR_APPROVER_IS_REQUESTER: "Orang yang sama tidak dapat menjawab atau memutuskan. Minta orang lain.",
};
export const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
export const stay = (p: PaketState, error: string): PaketState => ({ error, n: p.n ?? 0 });

export async function runPaket<R>(p: PaketState, f: FormData, reasons: Record<string, string>, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => string): Promise<PaketState> {
  const next = (s: PaketState): PaketState => ({ ...s, n: (p.n ?? 0) + 1 });
  const key = str(f, "key");
  if (!UUID.test(key)) return next({ error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, COPY.ERR_FORBIDDEN);
  if (staleContext(f, rc.active.context)) return stay(p, STALE_CONTEXT);
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    if (e instanceof CommandError) {
      const { reason = "" } = e as { reason?: string };
      if (reason === "restore_changed") revalidatePath("/kasir/paket-saldo", "layout"); // the form sends the numbers the page shows
      const error = reasons[reason] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
      return known(e) ? next({ error }) : stay(p, error);
    }
    if (known(e)) return next({ error: "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap)." });
    console.error("paket-saldo: action failed", { error: e instanceof Error ? e.name : "unknown" });
    return stay(p, "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.");
  }
  for (const at of ["/kasir", "/permintaan", "/persetujuan"]) revalidatePath(at, "layout");
  return next({ ok: done(r) });
}
