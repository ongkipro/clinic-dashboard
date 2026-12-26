"use server";
// Katalog › Impor dari Spreadsheet actions (GAP-07, HYG-AUDIT-63; PR-41, PR-42, IAM-11). Owner and Admin Pusat (catalog
// configuration); branch prices only for the Owner (the database refuses Admin Pusat anyway, branch_price_set). Each refuses a form
// rendered in another context first (HYG-009 B2-1). The dry run writes nothing; the apply carries the form's idempotency key
// (rotated after a known answer: n; kept after an unknown outcome so a resend replays, kasir/retry.ts).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { applyCatalogImport, type CatalogPlan, planCatalogImport, readCatalogSheet } from "../../../../modules/import/catalog-import";
import { ImportRowError } from "../../../../modules/import/row-error";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { envOf } from "../../../../modules/platform/residency";
import { known } from "../../kasir/retry";
import { applyRefusal, type SheetApplyState, type SheetDryState } from "../../_impor/sheet-types";
import { NOT_READ, unsure } from "../../../../lib/unsure";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMPORTERS = ["owner", "admin_pusat"];
const FORBIDDEN = "Hanya Owner atau Admin Pusat yang dapat mengimpor katalog.";
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

async function context(f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || !IMPORTERS.includes(rc.active.context.actingRole)) return { error: FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  return { c: rc.active.context };
}

const COUNT = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 2_000;
function expectation(raw: string): CatalogPlan["counts"] | null {
  try {
    const e = JSON.parse(raw) as Record<string, unknown>;
    return ["create", "update", "unchanged", "prices"].every((k) => COUNT(e[k]))
      ? { create: e.create as number, update: e.update as number, unchanged: e.unchanged as number, prices: e.prices as number } : null;
  } catch {
    return null;
  }
}

export async function dryRunCatalogAction(prev: SheetDryState, f: FormData): Promise<SheetDryState> {
  const n = (prev.n ?? 0) + 1;
  const x = await context(f);
  if ("error" in x) return { error: x.error, n };
  const read = readCatalogSheet(str(f, "sheet"));
  if (!read.ok) return { issues: read.issues, error: `Ditemukan ${read.issues.length} kesalahan pada berkas.`, n };
  let planned;
  try {
    planned = await withTenantContext(await appPool(), x.c, (db) => planCatalogImport(db, read.items, x.c.actingRole === "owner"));
  } catch (e) {
    return { error: unsure("katalog/impor", e, NOT_READ), n };
  }
  if (!planned.ok) return { issues: planned.issues, error: `Ditemukan ${planned.issues.length} kesalahan pada berkas.`, n };
  return { catalog: planned.plan, n };
}

export async function applyCatalogAction(prev: SheetApplyState, f: FormData): Promise<SheetApplyState> {
  const n = (prev.n ?? 0) + 1;
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman.", n };
  const x = await context(f);
  if ("error" in x) return { error: x.error, n };
  // MIG-2: outside production only a file declared synthetic is imported.
  if (envOf(process.env.DEPLOY_ENV) !== "production" && f.get("synthetic") !== "on") {
    return { error: "Di sini hanya data contoh yang boleh diimpor. Centang pernyataan data contoh.", n };
  }
  const read = readCatalogSheet(str(f, "sheet"));
  if (!read.ok) return { issues: read.issues, error: "Berkas berubah dan tidak lolos pemeriksaan. Jalankan uji coba lagi.", n };
  // Review m6: the counts the person confirmed after the dry run; the apply refuses a plan that differs.
  const expect = expectation(str(f, "expect"));
  if (!expect) return { error: "Jalankan uji coba lagi sebelum menerapkan.", n };
  try {
    const r = await withTenantContext(await appPool(), x.c, (db) => applyCatalogImport(db, key, read.items, x.c.actingRole === "owner", expect));
    revalidatePath("/katalog", "layout");
    const done = `${r.created} item baru, ${r.updated} item diperbarui, ${r.prices} harga cabang diubah; ${r.unchanged} item tetap.`;
    const services = r.created > 0 && read.items.some((i) => i.kind === "service");
    return { ...(services ? { link: { label: "Lengkapi Layanan", href: "/layanan?kategori=none" } } : {}), ok: r.replayed ? `Impor ini sudah diterapkan sebelumnya; tidak ada perubahan baru. ${done}` : `Impor diterapkan: ${done}`, n };
  } catch (e) {
    if (e instanceof ImportRowError) return { error: applyRefusal(e.code, e.rowNo, e.reason), n };
    if (e instanceof CommandError && e.code === "ERR_IDEMPOTENCY_CONFLICT") {
      return { error: "Berkas ini berbeda dari yang tadi dikirim di halaman ini, jadi belum diimpor. Muat ulang halaman, lalu jalankan uji coba lagi.", n: prev.n ?? 0, keep: true };
    }
    if (known(e)) return { error: applyRefusal((e as CommandError).code, 0), n };
    return { error: unsure("katalog/impor apply", e, "Impor belum pasti tersimpan. Tekan Terapkan lagi: impor yang sama tidak masuk dua kali."), n: prev.n ?? 0, keep: true };
  }
}
