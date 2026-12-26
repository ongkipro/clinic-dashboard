"use server";
// Set and take away the photo of a staff member or a product (0636). The database decides who may (photo_actor); this names the refusal. The same picture twice is one version,
// so a second press is harmless and the form needs no key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../context/context";
import { appPool, requestContext } from "../context/store";
import { checkPhoto, PHOTO_MAX_BYTES, removePhoto, setPhoto } from "./photos";

export type PhotoState = { ok?: string; error?: string; n?: number };

const REASON: Record<string, string> = {
  size: "Foto ini terlalu besar setelah diperkecil. Pilih foto lain.",
  type: "Berkas ini bukan foto JPEG, PNG, atau WebP. Pilih foto lain.",
  broken: "Foto ini rusak atau tidak terkirim utuh. Pilih lagi fotonya, lalu simpan.",
  exif: "Foto masih membawa data kamera atau lokasi. Pilih ulang fotonya di halaman ini.",
  storage: "Foto belum bisa disimpan karena tempat penyimpanannya sedang tidak tersedia. Hubungi KlinikMu.",
};
const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah foto ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan. Muat ulang halaman.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};

export async function photoAction(p: PhotoState, f: FormData): Promise<PhotoState> {
  const n = (p.n ?? 0) + 1;
  const kind = str(f, "kind");
  const id = str(f, "id");
  const away = str(f, "remove") === "1";
  if ((kind !== "staff" && kind !== "item") || !UUID.test(id)) return { error: MESSAGES.ERR_NOT_FOUND, n };
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: MESSAGES.ERR_FORBIDDEN, n };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n };
  const file = f.get("file");
  if (!away && (!(file instanceof Blob) || file.size === 0)) return { error: "Pilih foto terlebih dahulu.", n };
  try {
    let bytes: Buffer | null = null;
    if (!away) {
      if ((file as Blob).size > PHOTO_MAX_BYTES) return { error: REASON.size, n };
      bytes = Buffer.from(await (file as Blob).arrayBuffer());
      checkPhoto(bytes);
    }
    await withTenantContext(await appPool(), rc.active.context, (db) => (bytes ? setPhoto(db, kind, id, bytes) : removePhoto(db, kind, id)));
  } catch (e) {
    if (e instanceof CommandError) return { error: REASON[e.reason ?? ""] ?? MESSAGES[e.code] ?? MESSAGES.ERR_FORBIDDEN, n };
    return { error: unsure("foto", e), n };
  }
  // Every avatar of a staff member reads the list of the shell; a product stands in lists of several areas.
  revalidatePath("/", "layout");
  return { ok: away ? "Foto dihapus." : "Foto disimpan.", n };
}
