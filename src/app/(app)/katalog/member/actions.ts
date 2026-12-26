"use server";
// Program Member actions (MF-5): Buat Level and Tutup Level. The owner only; the terms of a level never change.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID, wholeOf } from "../../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../../lib/refusal-text";
import { unsure } from "../../../../lib/unsure";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { createLevel, endLevel } from "../../../../modules/promo/members";
import { rupiahOf } from "../../../../modules/settings/spec";
import { nAfter } from "../../kasir/retry";

type LevelField = "name" | "deposit" | "percent" | "days";
export type LevelState = { error?: string; ok?: string; n?: number; fields?: Partial<Record<LevelField, string>>; values?: Record<string, string[]> };
const REASON: Record<string, string> = { member_level_name: "Sudah ada level dengan nama ini. Pakai nama lain, atau tutup level yang lama dulu." };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Hanya Owner yang membuat dan menutup level member.", ERR_NOT_FOUND: "Tindakan atau levelnya tidak ditemukan. Muat ulang halaman.", ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.", ERR_TENANT_SUSPENDED: CLINIC_CLOSED, ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
};
const keep = (f: FormData) => Object.fromEntries(["name", "deposit", "percent", "days", "itemIds"].map((k) => [k, f.getAll(k).filter((v): v is string => typeof v === "string")]));

async function run(p: LevelState, f: FormData, fn: (db: Db) => Promise<unknown>, ok: string): Promise<LevelState> {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: p.n ?? 0 };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: p.n ?? 0, values: keep(f) };
  try {
    await withTenantContext(await appPool(), rc.active.context, fn);
  } catch (e) {
    if (!(e instanceof CommandError)) return { error: unsure("member-level", e), n: p.n ?? 0, values: keep(f) };
    const error = REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_INVALID_INPUT;
    return { error, n: nAfter(p, e), values: keep(f) };
  }
  revalidatePath("/katalog/member");
  revalidatePath("/kasir", "layout");
  return { ok, n: (p.n ?? 0) + 1 };
}

export async function createLevelAction(p: LevelState, f: FormData): Promise<LevelState> {
  const no = (error: string): LevelState => ({ error, n: p.n ?? 0, values: keep(f) }); // the key was not used: it stays
  const key = str(f, "key"), name = str(f, "name").replace(/\s+/g, " ");
  const deposit = rupiahOf(str(f, "deposit")), percent = wholeOf(str(f, "percent")), days = wholeOf(str(f, "days"));
  const all = str(f, "scope") !== "some";
  const itemIds = all ? [] : [...new Set(f.getAll("itemIds").map(String))];
  if (!UUID.test(key)) return { ...no(COPY.ERR_INVALID_INPUT), n: (p.n ?? 0) + 1 }; // only a remount draws a valid one
  const fields: LevelState["fields"] = {
    ...(name.length < 2 || name.length > 40 ? { name: "Isi nama level, 2 sampai 40 huruf." } : {}),
    ...(!Number.isSafeInteger(deposit) || deposit < 1 ? { deposit: "Isi deposit dalam rupiah. Contoh: 5.000.000." } : {}),
    ...(!Number.isInteger(percent) || percent < 1 || percent > 99 ? { percent: "Isi potongan, 1 sampai 99 persen." } : {}),
    ...(!Number.isInteger(days) || days < 1 || days > 1095 ? { days: "Isi masa member, 1 sampai 1.095 hari." } : {}),
  };
  if (Object.keys(fields).length > 0) return { ...no(COPY.ERR_INVALID_INPUT), fields };
  if (!all && (itemIds.length === 0 || itemIds.length > 200 || !itemIds.every((x) => UUID.test(x)))) return no("Pilih minimal satu tindakan, atau pilih Semua tindakan.");
  const s = await run(p, f, (db) => createLevel(db, key, { name, deposit, percent, days, itemIds }), "");
  if (!s.error) redirect("/katalog/member");
  return s;
}
export async function endLevelAction(p: LevelState, f: FormData): Promise<LevelState> {
  const level = str(f, "level");
  if (!UUID.test(level)) return { error: COPY.ERR_NOT_FOUND, n: p.n ?? 0 };
  return run(p, f, (db) => endLevel(db, level), "Level ditutup. Member yang ada tetap mendapat potongan sampai masanya habis.");
}
