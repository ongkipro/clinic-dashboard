"use server";
// Stok › Impor Stok Awal actions (GAP-07, HYG-AUDIT-63; PR-17, PR-46, DEC-143 (1), DEC-161). The stock receivers: pharmacist (its
// active branch) and purchasing (a branch of its tenant); the database decides role and branch (stock_actor). Each refuses a form
// rendered in another context first (HYG-009 B2-1). The dry run writes nothing; the apply carries the form's idempotency key
// (rotated after a known answer: n; kept after an unknown outcome so a resend replays, kasir/retry.ts, and after a refusal before
// the database call).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { ImportRowError } from "../../../../modules/import/row-error";
import { applyStockImport, planStockImport, readStockSheet, type StockExpectation } from "../../../../modules/import/stock-opening";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { envOf } from "../../../../modules/platform/residency";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { known } from "../../kasir/retry";
import { applyRefusal, type SheetApplyState, type SheetDryState } from "../../_impor/sheet-types";
import { NOT_READ, unsure } from "../../../../lib/unsure";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMPORTERS = ["pharmacist", "purchasing"];
const FORBIDDEN = "Hanya Apoteker atau Pembelian yang dapat mengimpor stok awal.";
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string) : "");

async function context(f: FormData) {
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked" || !IMPORTERS.includes(rc.active.context.actingRole)) return { error: FORBIDDEN };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT };
  const c = rc.active.context;
  // A pharmacist imports into its active branch; purchasing names the branch (the database refuses another tenant's).
  const branch = c.actingRole === "pharmacist" ? c.activeBranchId : str(f, "branch");
  if (!branch || !UUID.test(branch)) return { error: c.actingRole === "pharmacist" ? "Pilih cabang aktif di Saya › Ganti Cabang." : "Pilih cabang." };
  return { c, branch };
}

function expectation(raw: string): StockExpectation | null {
  try {
    const e = JSON.parse(raw) as Record<string, unknown>;
    const ok = Number.isSafeInteger(e.rows) && Number.isSafeInteger(e.newItems) && typeof e.valueIdr === "string" && /^\d{1,25}$/.test(e.valueIdr);
    return ok ? { rows: e.rows as number, newItems: e.newItems as number, valueIdr: e.valueIdr as string } : null;
  } catch {
    return null;
  }
}

export async function dryRunStockAction(prev: SheetDryState, f: FormData): Promise<SheetDryState> {
  const n = (prev.n ?? 0) + 1;
  const x = await context(f);
  if ("error" in x) return { error: x.error, n };
  const read = readStockSheet(str(f, "sheet"));
  if (!read.ok) return { issues: read.issues, error: `Ditemukan ${read.issues.length} kesalahan pada berkas.`, n };
  try {
    const planned = await withTenantContext(await appPool(), x.c, (db) => planStockImport(db, x.branch, read.rows));
    if (!planned.ok) return { issues: planned.issues, error: `Ditemukan ${planned.issues.length} kesalahan pada berkas.`, n };
    return { stock: planned.plan, n };
  } catch (e) {
    if (e instanceof CommandError) return { error: applyRefusal(e.code, 0, (e as ImportRowError).reason).replace(" Tidak ada yang diimpor.", ""), n };
    return { error: unsure("stok/impor", e, NOT_READ), n };
  }
}

export async function applyStockAction(prev: SheetApplyState, f: FormData): Promise<SheetApplyState> {
  const n = (prev.n ?? 0) + 1;
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: "Formulir kedaluwarsa. Muat ulang halaman.", n };
  // HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the apply keeps its key (unused, or the one
  // to keep after an unknown outcome); a malformed key still rotates. An edit of the file or branch draws a new key anyway (sheet-view).
  const kept = prev.n ?? 0;
  const x = await context(f);
  if ("error" in x) return { error: x.error, n: kept };
  // MIG-2: outside production only a file declared synthetic is imported.
  if (envOf(process.env.DEPLOY_ENV) !== "production" && f.get("synthetic") !== "on") {
    return { error: "Di sini hanya data contoh yang boleh diimpor. Centang pernyataan data contoh.", n: kept };
  }
  const read = readStockSheet(str(f, "sheet"));
  if (!read.ok) return { issues: read.issues, error: "Berkas berubah dan tidak lolos pemeriksaan. Jalankan uji coba lagi.", n: kept };
  // Review m6: the rows, new items and value the person confirmed after the dry run; the apply refuses a plan that differs.
  const expect = expectation(str(f, "expect"));
  if (!expect) return { error: "Jalankan uji coba lagi sebelum menerapkan.", n: kept };
  try {
    const r = await withTenantContext(await appPool(), x.c, (db) => applyStockImport(db, key, x.branch, read.rows, expect));
    revalidatePath("/stok", "layout");
    const done = `${r.rows} baris stok awal diterima ke ${r.batches} batch${r.newItems ? `, ${r.newItems} item baru di Master Item` : ""}.`;
    return { ok: r.replayed ? `Impor ini sudah diterapkan sebelumnya; tidak ada stok yang diterima dua kali. ${done}` : `Impor diterapkan: ${done}`, n };
  } catch (e) {
    if (e instanceof ImportRowError) return { error: applyRefusal(e.code, e.rowNo, e.reason), n };
    if (e instanceof GoLiveBlockedError) return { error: "Data sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", n };
    if (e instanceof CommandError && e.code === "ERR_IDEMPOTENCY_CONFLICT") {
      return { error: "Berkas ini berbeda dari yang tadi dikirim di halaman ini, jadi belum diimpor. Muat ulang halaman, lalu jalankan uji coba lagi.", n: prev.n ?? 0, keep: true };
    }
    if (known(e)) return { error: applyRefusal((e as CommandError).code, 0), n };
    console.error("stok/impor: apply failed", { error: e instanceof Error ? e.name : "unknown" });
    return { error: "Impor belum pasti tersimpan. Tekan Terapkan lagi: impor yang sama tidak masuk dua kali.", n: prev.n ?? 0, keep: true };
  }
}
