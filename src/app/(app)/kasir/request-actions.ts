"use server";
// Tarik Permintaan on the bill (PIM-01): who asked for a discount or a cancellation takes it back. The database allows only the own, still waiting
// request (approval_cancel); a discount line then stands at the normal price again (discount_sync). No key: a second press finds nothing to withdraw.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { cancelApproval } from "../../../modules/approvals/approvals";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";

/** `over`: the request does not wait any more, withdrawn now or answered before; the bill behind the question has changed. */
export type WithdrawState = { error?: string; over?: string };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk menarik permintaan ini. Minta kasir yang mengajukannya.",
  ERR_VERSION_CONFLICT: "Tagihan ini sudah berubah. Muat ulang halaman, lalu coba lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};
const refresh = () => {
  revalidatePath("/kasir", "layout");
  revalidatePath("/persetujuan");
};

export async function withdrawRequestAction(_: WithdrawState, f: FormData): Promise<WithdrawState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  const approval = str(f, "approval");
  if (!UUID.test(approval) || !UUID.test(str(f, "invoice"))) return { error: "Permintaan ini tidak dikenali. Muat ulang halaman, lalu coba lagi." };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => cancelApproval(db, approval));
  } catch (e) {
    if (!(e instanceof CommandError)) return { error: unsure("tarik permintaan", e, "Penarikan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.") };
    if (e.code !== "ERR_NOT_FOUND") return { error: COPY[e.code] ?? COPY.ERR_FORBIDDEN };
    refresh(); // the manager was quicker, or a second press
    return { over: "Permintaan ini sudah diputuskan atau ditarik. Lihat tagihannya." };
  }
  refresh();
  return { over: str(f, "what") === "void" ? "Permintaan pembatalan ditarik. Tagihan tetap berlaku." : "Permintaan diskon ditarik. Baris ini kembali ke harga normal." };
}
