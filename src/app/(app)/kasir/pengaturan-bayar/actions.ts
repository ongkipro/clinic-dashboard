"use server";
// Data Penyedia (0655): the owner saves what the payment provider gave. Every save asks the authenticator code, because the keys and the account the money
// comes to are in it. A typed key is never sent back: an answer carries words only.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { verifyStepUp } from "../../../../auth/server";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { EncryptionUnavailableError } from "../../../../lib/keys/runtime";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { saveProviderDetails } from "../../../../modules/payments/provider";
import { readProvider } from "../../../../modules/payments/provider-labels";
import { roomProof } from "../../ruang/step-up";

export type ProviderState = { error?: string; ok?: string; fields?: Record<string, string>; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang bisa mengisi data penyedia.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_VERSION_CONFLICT: "Data ini sudah diubah dari tempat lain. Muat ulang halaman, lalu isi lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const TOTP = "Isi 6 angka terbaru dari aplikasi autentikator.";

export async function saveProviderAction(prev: ProviderState, f: FormData): Promise<ProviderState> {
  const n = (prev.n ?? 0) + 1, stay = (error: string, fields?: Record<string, string>): ProviderState => ({ error, fields, n: prev.n });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") return stay(COPY.ERR_FORBIDDEN);
  const c = rc.active.context;
  if (staleContext(f, c)) return stay(STALE_CONTEXT);
  const key = str(f, "key"), version = Number(str(f, "version"));
  if (!UUID.test(key) || !Number.isSafeInteger(version) || version < 0) return stay("Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.");
  const r = readProvider(f);
  if ("error" in r) return stay(r.error, r.fields);
  const proof = await roomProof(str(f, "totp_code"), true);
  if (!proof) return stay(TOTP, { totp_code: TOTP });
  try {
    const out = await withTenantContext(await appPool(), c, async (db) => {
      if (!(await verifyStepUp(db, proof))) throw new CommandError("ERR_FORBIDDEN", "totp");
      return saveProviderDetails(db, c.tenantId, key, version, r.x, r.keys);
    });
    revalidatePath("/kasir/pengaturan-bayar");
    return { ok: out.dropped ? "Data disimpan. Kunci yang lama dihapus karena penyedia, Merchant ID, atau mode berubah. Isi kunci yang baru." : "Data disimpan. Pembayaran online belum menyala.", n };
  } catch (e) {
    if (e instanceof EncryptionUnavailableError) return { error: "Kunci belum bisa disimpan dengan aman di server ini. Hubungi KlinikMu.", n };
    if (e instanceof CommandError) return e.reason === "totp" ? stay(TOTP, { totp_code: TOTP }) : e.code === "ERR_IDEMPOTENCY_CONFLICT" ? stay(SENT_BEFORE) : { error: COPY[e.code] ?? COPY.ERR_INVALID_INPUT, n };
    return stay(unsure("kasir/pengaturan-bayar", e));
  }
}
