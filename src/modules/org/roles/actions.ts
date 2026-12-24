"use server";
// Saya › Ganti Peran: the assigned person confirms or declines an Owner grant (DEC-031 D7).
// The request id comes from the form; the database accepts it only from the person the
// grant names (role_owner_confirm), in the request's active context.
// Pengguna & Akses › Menunggu jawaban: an Owner withdraws an Owner grant nobody has answered yet (role_owner_grant_withdraw, N07).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { STALE_CONTEXT, staleContext } from "../context/context";
import { appPool, requestContext } from "../context/store";
import { answerOwnerGrant, withdrawOwnerGrant } from "./roles";
import { unsure } from "../../../lib/unsure";

export type OwnerGrantState = { error?: string; ok?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function answerOwnerGrantAction(_p: OwnerGrantState, f: FormData): Promise<OwnerGrantState> {
  const id = f.get("id");
  const answer = f.get("answer");
  if (typeof id !== "string" || !UUID.test(id) || (answer !== "terima" && answer !== "tolak")) return { error: "Pilihan ini tidak dikenali. Muat ulang halaman, lalu coba lagi." };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses untuk mengubah peran ini." };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    const r = await withTenantContext(await appPool(), rc.active.context, (db) => answerOwnerGrant(db, id, answer === "terima"));
    revalidatePath("/saya/peran");
    if (r === "lapsed") return { error: "Penunjukan ini sudah tidak berlaku. Minta penunjukan baru ke Owner." };
    return { ok: r === "approved" ? "Peran Owner aktif. Pilih Owner di daftar peran untuk memakainya." : "Penunjukan Owner ditolak." };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "P0002") return { error: "Penunjukan ini sudah tidak menunggu jawaban Anda." };
    return { error: unsure("owner grant", e) };
  }
}

export async function withdrawOwnerGrantAction(_p: OwnerGrantState, f: FormData): Promise<OwnerGrantState> {
  const id = f.get("id");
  if (typeof id !== "string" || !UUID.test(id)) return { error: "Pilihan ini tidak dikenali. Muat ulang halaman, lalu coba lagi." };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: "Anda tidak memiliki akses untuk mengubah peran ini." };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => withdrawOwnerGrant(db, id));
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== "P0002" && code !== "42501") {
      console.error("owner grant: withdraw failed", { error: e instanceof Error ? e.name : "unknown" });
      return { error: "Belum pasti dibatalkan. Muat ulang halaman untuk melihat keadaannya." };
    }
    revalidatePath("/pengguna-akses");
    return { error: code === "P0002" ? "Permintaan ini sudah dijawab atau sudah dibatalkan." : "Hanya Owner yang dapat membatalkan permintaan ini." };
  }
  revalidatePath("/pengguna-akses");
  return { ok: "Permintaan menjadi Owner dibatalkan." };
}
