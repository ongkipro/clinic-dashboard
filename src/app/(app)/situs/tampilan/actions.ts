"use server";
// Situs Klinik > Tampilan (0430): the look is live at once. `rev` is what the form was drawn from: a second press of the same choice is the same
// answer, another person's change in between is a refusal, never an overwrite.
import { revalidatePath } from "next/cache";
import { COVERS, type Mood, MOODS, type SectionId, SECTIONS } from "../../../../site-designs/_contract";
import { backToDefault } from "../../../../modules/public-site/design";
import { getSiteLook, saveSiteLook, type SiteLookForm } from "../../../../modules/public-site/look";
import { runAction, type SitusActionState } from "../run";

const HEX = /^#[0-9A-F]{6}$/;
const CHANGED = "Tampilan ini diubah orang lain setelah Anda membukanya. Muat ulang halaman, lalu pilih lagi.";

export async function saveLookAction(_prev: SitusActionState, f: FormData): Promise<SitusActionState> {
  const mood = String(f.get("mood") ?? "") as Mood;
  const cover = String(f.get("cover") ?? "") as SiteLookForm["cover"];
  const order = f.getAll("order").map(String) as SectionId[];
  const accent = String(f.get("accent") ?? "").trim().toUpperCase();
  const rev = Number(f.get("rev"));
  if (!MOODS.includes(mood) || !COVERS.includes(cover) || !Number.isSafeInteger(rev) || order.length !== SECTIONS.length || !SECTIONS.every((s) => order.includes(s))) {
    return { error: "Pilihan tampilan belum lengkap. Muat ulang halaman, lalu pilih lagi." };
  }
  if (!HEX.test(accent)) return { error: "Warna harus tanda # diikuti 6 angka atau huruf A sampai F, contoh #0A6E86." };
  const v = { mood, cover, order, accent, steps: f.get("steps") === "on", licence: f.get("licence") === "on" };
  const res = await runAction(f, async (db) => {
    const now = await getSiteLook(db);
    if (!now) return { error: "Simpan identitas situs terlebih dahulu." };
    const ok = { ok: "Tampilan tersimpan. Situs yang sudah terbit langsung memakainya." };
    const same = now.mood === mood && now.cover === cover && now.order.join() === order.join() && (now.accent ?? "").toUpperCase() === accent && now.steps === v.steps && now.licence === v.licence;
    if (same) return ok;
    await saveSiteLook(db, { ...v, rev });
    return ok;
  }, { ERR_CONFLICT: CHANGED });
  if (res.ok) revalidatePath("/situs/tampilan");
  return res;
}

export async function backToDefaultAction(_prev: SitusActionState, f: FormData): Promise<SitusActionState> {
  const res = await runAction(f, async (db) => ((await backToDefault(db)) ? { ok: "Situs memakai tampilan standar lagi." } : { ok: "Situs sudah memakai tampilan standar." }));
  if (res.ok) revalidatePath("/situs/tampilan");
  return res;
}
