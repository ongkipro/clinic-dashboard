"use server";
// Gudang & Depot actions (PR-89, T-061; HYG-NAV-2): Tambah Depot and Pindah Antar Depot (pharmacist, purchasing; the database decides
// authority, branch and availability under a row lock). Each refuses a form rendered in another context first (HYG-009 B2-1); every write
// carries the form's per-mount idempotency key (a new mount after a database answer; kept after an unknown outcome or a refusal before
// the database call). Inter-branch transfers stay in Pembelian ▸ Transfer.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../../db/rls/context";
import { CommandError } from "../../../../lib/command";
import { str, UUID } from "../../../../lib/form";
import { unsure } from "../../../../lib/unsure";
import { createDepot, type DepotKind, refusedLines, transferBetweenDepots, updateDepot } from "../../../../modules/inventory/depots/depots";
import { STALE_CONTEXT, staleContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { GoLiveBlockedError } from "../../../../modules/vendor/profile/profile";
import { DEPOT_WRITERS } from "./data";
import { refusedText, STOCK_REFUSED } from "../labels";
import { qtyField } from "../../../../modules/import/sheet";
import { checkMove } from "./model";

export type DepotState = { error?: string; ok?: string; n?: number };
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat mengubah depot.",
  ERR_NOT_FOUND: "Depot atau batch tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_VERSION_CONFLICT: "Stok sudah berubah. Muat ulang halaman.",
  ERR_STOCK_INSUFFICIENT: "Stok tidak cukup di depot asal.",
  ERR_STOCK_UNFIT: "Batch ini tidak layak dipakai (kedaluwarsa, ditarik, atau karantina).",
  ERR_TENANT_SUSPENDED: "Akses klinik sedang dibatasi, jadi depot belum bisa diubah. Tanyakan ke Owner.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian yang sekarang belum disimpan, karena formulir ini sudah terkirim dengan isi lain. Muat ulang halaman.",
};
const REASON: Record<string, string> = {
  name_in_use: "Nama depot sudah dipakai di cabang ini.",
  "the depot holds stock": "Depot ini masih berisi stok atau vial terbuka. Pindahkan dulu isinya, lalu nonaktifkan.",
  room: "Pilih ruang tindakan di cabang ini.",
};

async function run(prev: DepotState, f: FormData, ok: string, work: (db: Db, key: string) => Promise<unknown>, explain?: (db: Db) => Promise<string | null>): Promise<DepotState> {
  const n = (prev.n ?? 0) + 1;
  // HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to
  // keep after an unknown outcome); a malformed key still rotates (only a remount draws a valid one).
  const kept = prev.n ?? 0;
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return { error: COPY.ERR_FORBIDDEN, n: kept };
  if (staleContext(f, rc.active.context)) return { error: STALE_CONTEXT, n: kept };
  // this surface is PH / PU only (19 §2.9, nav); the database also admits admin_pusat for depot_create, so the page boundary is enforced
  // here before any command (review r1 P1)
  if (!DEPOT_WRITERS.includes(rc.active.context.actingRole)) return { error: COPY.ERR_FORBIDDEN, n: kept };
  const key = str(f, "key");
  if (!UUID.test(key)) return { error: COPY.ERR_VERSION_CONFLICT, n };
  try {
    await withTenantContext(await appPool(), rc.active.context, (db) => work(db, key));
  } catch (e) {
    if (e instanceof GoLiveBlockedError) return { error: "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.", n };
    // ERR_IDEMPOTENCY_CONFLICT keeps the key (kasir/retry.ts `known`): the first post may have committed.
    const c = rc.active.context;
    if (explain && e instanceof CommandError && STOCK_REFUSED.has(e.code)) {
      const which = await withTenantContext(await appPool(), c, explain).catch(() => null);
      if (which) return { error: which, n };
    }
    if (e instanceof CommandError) return { error: REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN, n: e.code === "ERR_IDEMPOTENCY_CONFLICT" ? prev.n ?? 0 : n };
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-2 MINOR-4).
    return { error: unsure("depot", e), n: prev.n ?? 0 };
  }
  revalidatePath("/stok/depot");
  return { ok, n };
}

export async function createDepotAction(prev: DepotState, f: FormData): Promise<DepotState> {
  const name = str(f, "name");
  const kind = str(f, "kind") as DepotKind;
  const branch = str(f, "branch");
  const room = kind === "ruang" ? str(f, "room") : "";
  if (room && !UUID.test(room)) return { error: "Pilih ruang tindakan dari daftar.", n: prev.n ?? 0 };
  if (name.length < 2 || name.length > 60 || !["gudang", "ruang", "apotek"].includes(kind)) return { error: "Isi nama depot, 2 sampai 60 huruf, dan pilih jenisnya.", n: prev.n ?? 0 };
  return run(prev, f, "Depot ditambahkan.", (db, key) => createDepot(db, key, { branchId: UUID.test(branch) ? branch : null, name, kind, roomId: room || null }));
}

export async function moveAction(prev: DepotState, f: FormData): Promise<DepotState> {
  // Round 3: the shared Indonesian quantity rule ("." thousands, "," decimal; 3 decimals here as before), then the depot check.
  // One row per batch, posted as repeated fields in the same order.
  const [from, to] = [str(f, "from"), str(f, "to")];
  const amounts = f.getAll("quantity");
  const rows = f.getAll("batch").map((b, n) => ({ from, to, batch: String(b).trim(), quantity: qtyField(String(amounts[n] ?? "").trim(), 3) }));
  if (rows.length === 0) rows.push({ from, to, batch: "", quantity: "" });
  for (const i of rows) {
    const chk = checkMove(i, null);
    if (!chk.ok || !UUID.test(i.from) || !UUID.test(i.to) || !UUID.test(i.batch)) return { error: chk.ok ? COPY.ERR_INVALID_INPUT : chk.error, n: prev.n ?? 0 };
  }
  const lines = rows.map((i) => ({ batchId: i.batch, quantity: i.quantity }));
  return run(prev, f, rows.length === 1 ? "Stok dipindahkan." : `${rows.length} barang dipindahkan.`,
    (db, key) => transferBetweenDepots(db, key, { fromDepotId: from, toDepotId: to, lines }), async (db) => refusedText(await refusedLines(db, from, lines)));
}

// Ubah depot (HYG-AUDIT-46): name, the treatment room of a ruang depot, and Aktif (depot_save with an id; the database refuses
// deactivating a depot that still holds stock or an open vial, and a room of another branch). The default gudang stays active.
export async function updateDepotAction(prev: DepotState, f: FormData): Promise<DepotState> {
  const depot = str(f, "depot");
  const name = str(f, "name");
  const room = str(f, "room");
  if (!UUID.test(depot) || name.length < 2 || name.length > 60 || (room && !UUID.test(room))) return { error: "Isi nama depot, 2 sampai 60 huruf.", n: prev.n ?? 0 };
  const active = f.get("active") === "on"; // an unchecked box is absent from the form
  return run(prev, f, "Depot disimpan.", (db, key) => updateDepot(db, key, depot, { name, roomId: room || null, active }));
}
