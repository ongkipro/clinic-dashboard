"use server";
// Pengaturan > Halaman Masuk: the Owner saves what the staff's sign-in pages show, or gives the clinic another link (0647). The database checks the role and the version. Name and
// colour are the clinic's own (SET-1): a change here is a change there, with its history, and the look takes them from there.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type pg from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str } from "../../../../lib/form";
import { CLINIC_CLOSED } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { putSignInIcons, putSignInLogo, saveSignInLook, signInLook, type SignInLookSave } from "../../../../modules/org/sign-in-look/look";
import { rememberLook } from "../../../../modules/org/sign-in-look/device";
import { SIGN_IN_PICTURE_MAX } from "../../../../modules/org/sign-in-look/sizes";
import { changeSetting, SettingBoundsError, settingValue } from "../../../../modules/settings/settings";
import type { Value } from "../../../../modules/settings/spec";
import { checkAccent, COLORS } from "../../../../styles/tokens";

export type LookState = { ok?: string; error?: string; fields?: Record<string, string> };

const REASON: Record<string, string> = {
  size: "Gambar ini terlalu besar. Pilih gambar lain.",
  type: "Gunakan gambar JPEG, PNG, atau WebP. SVG belum bisa.",
  broken: "Gambar ini rusak atau tidak terkirim utuh. Pilih lagi gambarnya, lalu simpan.",
  exif: "Gambar masih membawa data kamera atau lokasi. Pilih ulang gambarnya di halaman ini.",
  storage: "Gambar belum bisa disimpan karena tempat penyimpanannya sedang tidak tersedia. Hubungi KlinikMu.",
};
const MESSAGES: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang dapat mengubah halaman masuk.",
  ERR_NOT_FOUND: "Gambarnya tidak ditemukan. Muat ulang halaman, lalu pilih lagi.",
  ERR_VERSION_CONFLICT: "Halaman masuk sudah diubah setelah Anda membukanya. Muat ulang halaman, lalu periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
};

async function run(f: FormData, area: string, fn: (db: pg.ClientBase) => Promise<{ key: string; enabled: boolean }>, ok: string): Promise<LookState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || rc.active.context.actingRole !== "owner") return { error: MESSAGES.ERR_FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  let saved;
  try {
    saved = await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (e instanceof SettingBoundsError) return { error: "Nama atau warna belum benar. Periksa lagi isiannya." };
    if (e instanceof CommandError) return { error: REASON[e.reason ?? ""] ?? MESSAGES[e.code] ?? MESSAGES.ERR_FORBIDDEN };
    return { error: unsure(area, e) };
  }
  await rememberLook(saved.enabled ? saved.key : null); // the Owner sees it on this device at once
  revalidatePath("/", "layout"); // the name and the icon stand on every page
  return { ok };
}

const picture = async (f: FormData, name: string): Promise<Buffer | null> => {
  const v = f.get(name);
  return v instanceof Blob && v.size > 0 ? Buffer.from(v.size > SIGN_IN_PICTURE_MAX ? new ArrayBuffer(SIGN_IN_PICTURE_MAX + 1) : await v.arrayBuffer()) : null;
};

export async function saveLookAction(_p: LookState, f: FormData): Promise<LookState> {
  const seen = Number(str(f, "seen") || NaN);
  const name = str(f, "nama").replace(/\s+/g, " ");
  const accent = str(f, "aksen").toUpperCase();
  const fields: Record<string, string> = {};
  if (name.length < 2 || name.length > 60) fields.nama = "Tulis nama klinik, 2 sampai 60 huruf.";
  if (!/^#[0-9A-F]{6}$/.test(accent)) fields.aksen = `Warna harus tanda # diikuti 6 angka atau huruf A sampai F, contoh ${COLORS.tint}.`;
  else {
    const c = checkAccent(accent);
    if (!c.ok) fields.aksen = `Warna ini terlalu terang, tulisan di atasnya sulit dibaca.${c.suggestion ? ` Yang terdekat dan terbaca: ${c.suggestion}.` : ""}`;
  }
  if (Object.keys(fields).length > 0) return { error: Object.values(fields)[0], fields };
  if (!Number.isSafeInteger(seen) || seen < 0) return { error: MESSAGES.ERR_VERSION_CONFLICT };
  const enabled = str(f, "tampil") === "on";
  return run(f, "halaman masuk", async (db) => {
    const now = await signInLook(db); // refuses everybody but the Owner before anything is written
    if (now.version !== seen) throw new CommandError("ERR_VERSION_CONFLICT", "the look changed");
    // SET-1 changed since the page was drawn: this save would put the old name or colour back.
    if (str(f, "nama_lama") !== now.now.name || str(f, "aksen_lama") !== (now.now.accent ?? "")) throw new CommandError("ERR_VERSION_CONFLICT", "name or colour changed");
    const [logo, ...icons] = await Promise.all(["logo_file", "ikon_512", "ikon_192", "ikon_48"].map((n) => picture(f, n)));
    if (name !== now.now.name || accent !== (now.now.accent ?? COLORS.tint).toUpperCase()) {
      const set = (await settingValue(db, "SET-1")) as Record<string, Value>;
      await changeSetting(db, { key: "SET-1", branchId: null, value: { ...set, ...(name !== now.now.name && { nama: name }), aksen: accent }, reason: "Diubah di Halaman Masuk" });
    }
    const v: SignInLookSave = { seen, enabled };
    const choice = str(f, "logo");
    if (choice === "none") v.logo = null;
    else if (choice === "site") {
      if (!now.now.logo || str(f, "logo_situs") !== now.now.logo) throw new CommandError("ERR_VERSION_CONFLICT", "another logo than the one on the screen");
      v.logo = now.now.logo.split(".")[0];
    } else if (choice === "new") {
      if (!logo) throw new CommandError("ERR_INVALID_INPUT", "broken");
      v.logo = await putSignInLogo(db, logo);
    }
    if (str(f, "ikon") === "none") v.icons = null;
    else if (str(f, "ikon") === "new") {
      if (!icons.every((b) => b !== null)) throw new CommandError("ERR_INVALID_INPUT", "broken");
      v.icons = await putSignInIcons(db, icons);
    }
    const saved = await saveSignInLook(db, v);
    // Somebody changed SET-1 in between: the Owner approves only what the screen showed, so nothing is kept.
    if (saved.name !== name || (saved.accent ?? COLORS.tint).toUpperCase() !== accent) throw new CommandError("ERR_VERSION_CONFLICT", "name or colour changed");
    return { ...saved, enabled };
  }, enabled ? "Tersimpan. Halaman masuk klinik memakai tampilan ini." : "Tersimpan. Halaman masuk memakai tampilan KlinikMu.");
}

export async function renewLinkAction(_p: LookState, f: FormData): Promise<LookState> {
  const seen = Number(str(f, "seen") || NaN);
  if (!Number.isSafeInteger(seen) || seen < 1) return { error: MESSAGES.ERR_VERSION_CONFLICT };
  return run(f, "tautan masuk", async (db) => {
    const { enabled } = await signInLook(db);
    return { ...(await saveSignInLook(db, { seen, enabled, newLink: true })), enabled };
  }, "Tautan baru siap. Tautan lama tidak lagi menampilkan klinik Anda.");
}
