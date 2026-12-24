"use server";
// Siapkan & Serahkan actions (UX-10, PR-18; T-065): Petakan Resep, Siapkan Bahan (+ Keluarkan), Siapkan Produk,
// Serahkan (seven checks), Cetak Etiket, Batalkan, and Keluarkan / Batalkan an open material request. Each refuses a form
// rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after a known answer: n;
// kept after an unknown outcome so a retry replays, and after a refusal before the database call) and lets the database decide authority.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { issuedToday } from "../../../modules/inventory/materials/issued";
import { cancelRequest, issueMaterials } from "../../../modules/inventory/materials/materials";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  cancelDispensing, CHECKS, type Check, type DispensingDetail, getDispensing, handOver, mapRecipe, prepareDispensing, prepareMaterials, printLabel, type Receiver, RELATIONS,
} from "../../../modules/pharmacy/pharmacy";
import { COSMETIC_CHECKS, handOverCosmetic } from "../../../modules/pharmacy/cosmetics";
import { type Release, releaseMedicine, settleDecline } from "../../../modules/pharmacy/product-bill";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";
import { amount } from "../ruang/sisa/labels";
import { batchText, BLOCKER_LABEL } from "./labels";
import { RX_REASON } from "./rx-reasons";
import { QTY_HINT, qtyField } from "../../../modules/import/sheet";

export type PharmacyFormState = { error?: string; ok?: string; n?: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi apotek ini.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Klinik sedang tidak melayani kunjungan.",
  ERR_IDEMPOTENCY_CONFLICT: "Aksi ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_STOCK_INSUFFICIENT: "Stok layak pakai di depot ini tidak cukup.",
  ERR_STOCK_UNFIT: "Batch kedaluwarsa, ditahan (karantina/suhu menyimpang), atau ditarik.",
};
const REASON: Record<string, string> = {
  vial_disposal_pending: "Sisa vial batch ini menunggu persetujuan untuk dibuang; pakai stok tersegel.",
  ...BLOCKER_LABEL,
  ...RX_REASON, // P17
  // HYG-AUDIT-25 (0175): also refused as a room material (Siapkan Bahan, Keluarkan Bahan).
  special_item: "Obat khusus (narkotika/psikotropika) tidak dapat diserahkan atau dikeluarkan sebagai bahan ruang tindakan.",
  // P03 (0232)
  product_not_declined: "Kasir sudah mencabut tanda tidak diambil. Muat ulang halaman.",
  no_prescriber: "Produk ini tidak berasal dari resep, jadi tidak ada dokter yang diberi tahu.",
  release: "Tulis alasannya (3–300 huruf).",
  release_medicine_only: "Hanya obat dari resep yang bisa diserahkan sebelum dibayar.",
  release_not_needed: "Obat ini tidak menunggu pembayaran. Muat ulang halaman, lalu serahkan seperti biasa.",
  release_visit_only: "Obat ini punya tagihan sendiri. Obat bisa diserahkan setelah tagihannya dibayar.",
  already_released: "Obat ini sudah diizinkan diserahkan sebelum dibayar. Muat ulang halaman.",
  product_already_invoiced: "Obat ini sudah ditagih, jadi tidak bisa digratiskan. Kembalikan uangnya lewat tagihannya di Kasir.",
  "complaint not found": "Keluhan atau insiden tidak ditemukan untuk pasien ini. Muat ulang halaman.",
  visit_closed: "Kunjungan ini sudah ditutup.",
  "dispensing handed": "Obat ini sudah diserahkan.",
  "dispensing cancelled": "Penyerahan obat ini sudah dibatalkan.",
  checks_incomplete: "Centang semua cek, atau tulis catatan pengecualian untuk cek yang tidak dicentang.",
  label_not_printed: "Cetak etiketnya sebelum menyerahkan. Racikan yang dibuat ulang perlu etiket baru.",
  "request issued": "Permintaan ini sudah dikeluarkan.",
  "request cancelled": "Permintaan ini sudah dibatalkan.",
  "request prepared": "Permintaan ini dibuat dari Siapkan Bahan; apoteker mengeluarkannya, tidak dibatalkan.",
  "a lapsed vial is open": "Di ruang tujuan masih ada vial terbuka dari batch yang sama yang sudah lewat batas pakai atau menunggu dibuang. Selesaikan Buang Sisa Vial itu dulu.",
  "source depot": "Pilih depot asal selain depot ruang tujuan, dan yang masih aktif.",
  "depot not found": "Depot asal tidak ditemukan di cabang ini. Muat ulang halaman.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
const next = (p: PharmacyFormState, s: PharmacyFormState): PharmacyFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep
// after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: PharmacyFormState, s: PharmacyFormState): PharmacyFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  console.error("apotek: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
// `fn` may answer its own text: what left the shelf, from which batch (N08).
async function run(p: PharmacyFormState, f: FormData, ok: string, fn: (db: Db, key: string) => Promise<unknown>): Promise<PharmacyFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  try {
    const said = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
    if (typeof said === "string") ok = said;
  } catch (e) {
    // An unknown outcome may have committed: keep n so the form keeps its key and a retry replays (HYG-AUDIT-2 MINOR-4).
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/apotek", "layout");
  revalidatePath("/pemeriksaan", "layout"); // the doctor's release (P03) stands on the prescription there
  return next(p, { ok });
}
// Item, amount and batch of what an issue took, read from its movements; null when it moved nothing.
async function issuedText(db: Db, request: string) {
  const x = (await issuedToday(db)).find((r) => r.request_id === request);
  return x && `Dikeluarkan ke ${x.to}: ${x.lines.map((l) => `${l.name} ${amount(Number(l.quantity), l.unit)} (batch ${l.batch_no})`).join(", ")}.`;
}
// What stops a product whose money is not at the clinic; a release without payment is no payment either.
const NO_MONEY = new Set<string | null>(["not_billed", "payment_unpaid", "partly_billed", "prescription_unsigned", "refund_pending", "refunded"]);
const paidFor = (d: DispensingDetail) => (d.state === "queued" || d.state === "prepared") && !d.release && !NO_MONEY.has(d.blocker);
async function dispensedText(db: Db, id: string, done: "prepared" | "handed") {
  const d = await getDispensing(db, id);
  const what = `${d.item.name} ${amount(Number(d.quantity), d.item.unit)}`;
  const batches = (done === "handed" ? d.batches : d.suggestion) ?? [];
  const from = batches.length ? `, batch ${batchText(batches, d.item.unit)}` : "";
  return done === "handed" ? `Diserahkan kepada pasien: ${what}${from}.` : `Disiapkan, menunggu diserahkan: ${what}${from}. Stok berkurang saat diserahkan.`;
}

// Petakan: a recipe row of a service version → a stock item and its quantity per treatment.
export async function mapAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const version = str(f, "version");
  const row = Number(str(f, "row"));
  const item = str(f, "item");
  const qty = qtyField(str(f, "qty")); // round 4: one quantity rule ("." thousands, "," decimal)
  if (!UUID.test(version) || !Number.isInteger(row) || row < 0 || row > 49) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(item)) return stay(p, { error: "Pilih item stok." });
  if (!QTY.test(qty) || Number(qty) <= 0) return stay(p, { error: `Tulis jumlah per tindakan. ${QTY_HINT}` });
  return run(p, f, "Baris resep dipetakan.", (db, key) => mapRecipe(db, key, version, row, { stockItemId: item, quantity: qty }));
}

// Siapkan Bahan: the selected treatment's request (pharmacist), then issued from the chosen depot in one step.
export async function prepareMaterialsAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const item = str(f, "item");
  const from = str(f, "from");
  if (!UUID.test(item)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(from)) return stay(p, { error: "Pilih depot asal bahan." });
  return run(p, f, "Bahan disiapkan dan dikeluarkan ke depot ruang.", async (db, key) => {
    const { requestId } = await prepareMaterials(db, key, item);
    // the issue's key derives from the form's key so a retried submit replays both steps
    await issueMaterials(db, `${key}:issue`, requestId, { fromDepotId: from });
    return issuedText(db, requestId);
  });
}

// Siapkan (product): the depot to dispense from; no stock moves (CLIN-017).
export async function prepareAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  const depot = str(f, "depot");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Disiapkan, menunggu diserahkan.", async (db, key) => {
    await prepareDispensing(db, key, id, UUID.test(depot) ? depot : null);
    return dispensedText(db, id, "prepared");
  });
}

// Cetak Etiket: records the print (the browser prints the label view).
export async function labelAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Etiket siap dicetak. Tekan Buka Dialog Cetak.", (db, key) => printLabel(db, key, id));
}

// P19 (0328): somebody else than the patient takes it. Empty = the patient; one of the two alone is refused.
function receiverOf(f: FormData): Receiver | null | "bad" {
  const [name, relation] = [str(f, "receiver"), str(f, "relation")];
  if (!name && !relation) return null;
  return name.length >= 2 && name.length <= 120 && (RELATIONS as readonly string[]).includes(relation) ? { name, relation: relation as Receiver["relation"] } : "bad";
}

// Serahkan: the seven checks (checkboxes c:<check>), an exception note covering unchecked ones.
export async function handOverAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const checks = Object.fromEntries(CHECKS.map((c) => [c, str(f, `c:${c}`) === "on"])) as Record<Check, boolean>;
  const note = str(f, "note");
  // a cosmetic without a prescription asks four of them (P17): the form names the ones it showed, the database decides
  const asked = str(f, "asked").split(" ").filter((c): c is Check => (CHECKS as readonly string[]).includes(c));
  const wanted = asked.length ? asked : CHECKS;
  const missing = wanted.some((c) => !checks[c]);
  if (missing && note.length < 3) return stay(p, { error: REASON.checks_incomplete });
  const receiver = receiverOf(f);
  if (receiver === "bad") return stay(p, { error: RX_REASON.receiver });
  return run(p, f, "Diserahkan kepada pasien.", async (db, key) => {
    await handOver(db, key, id, { checks: Object.fromEntries(wanted.map((c) => [c, checks[c]])), exceptionNote: missing ? note : null, receiver });
    return dispensedText(db, id, "handed");
  });
}

// Serahkan Produk (P3B, 0328): a paid cosmetic without a prescription, by the front office or the doctor. Four checks, no exception: that is the pharmacist's.
export async function handOverCosmeticAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (COSMETIC_CHECKS.some((c) => str(f, `c:${c}`) !== "on")) return stay(p, { error: "Centang semua cek dulu. Bila ada yang tidak bisa dicentang, minta apoteker atau dokter." });
  const receiver = receiverOf(f);
  if (receiver === "bad") return stay(p, { error: RX_REASON.receiver });
  return run(p, f, "Diserahkan kepada pasien.", (db, key) => handOverCosmetic(db, key, id, receiver).then(() => undefined));
}

export async function cancelAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (reason.length < 3) return stay(p, { error: "Tulis alasan pembatalan (minimal 3 huruf)." });
  return run(p, f, "Penyerahan dibatalkan.", async (db, key) => {
    const paid = paidFor(await getDispensing(db, id));
    await cancelDispensing(db, key, id, reason);
    return paid ? "Penyerahan dibatalkan. Barang ini sudah dibayar, jadi kasir sudah diberi tahu untuk mengembalikan uangnya." : undefined;
  });
}

// Keluarkan (HYG-AUDIT-22): one open material request issued whole from the chosen depot into its room depot
// (material_issue: pharmacist, once per request, FEFO; the room's consumption later moves nothing again).
export async function issueRequestAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const request = str(f, "request");
  const from = str(f, "from");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(from)) return stay(p, { error: "Pilih depot asal bahan." });
  return run(p, f, "Bahan dikeluarkan ke depot ruang.", async (db, key) => {
    await issueMaterials(db, key, request, { fromDepotId: from });
    return issuedText(db, request);
  });
}

// Batalkan permintaan bahan (HYG-AUDIT-22): an open request not issued yet; nothing moved, nothing to reverse.
export async function cancelRequestAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const request = str(f, "request");
  if (!UUID.test(request)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Permintaan bahan dibatalkan.", (db, key) => cancelRequest(db, key, request));
}

// Tidak diambil (P03, rulebook 27): the cashier marked it, the pharmacist takes it off the queue and may tell the doctor who wrote the prescription.
export async function settleDeclineAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  const tell = str(f, "tell") === "on";
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, tell ? "Dibatalkan karena tidak diambil. Dokter diberi tahu." : "Dibatalkan karena tidak diambil.", (db, key) => settleDecline(db, key, id, tell));
}

// Serahkan sebelum dibayar (P03, rulebook 26 and 23): for the patient's safety (billed after), or free for a complaint or incident of the same patient. Pharmacist
// here, doctor on the prescription.
export async function releaseAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  const why = str(f, "why"); // "safety", or complaint:<id> / incident:<id>
  const reason = str(f, "reason");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  const [kind, ref] = why.split(":");
  if (kind !== "safety" && !(UUID.test(ref ?? "") && (kind === "complaint" || kind === "incident"))) return stay(p, { error: "Pilih alasannya." });
  if (kind === "safety" && reason.length < 3) return stay(p, { error: "Tulis alasan keselamatannya (minimal 3 huruf)." });
  const r: Release = kind === "safety" ? { kind: "safety", reason } : { kind: "complaint", ...(kind === "complaint" ? { complaintId: ref } : { incidentId: ref }), ...(reason ? { reason } : {}) };
  return run(p, f, kind === "safety" ? "Obat boleh diserahkan sekarang. Kasir menagihnya setelah itu." : "Obat ini gratis dan boleh diserahkan sekarang.", (db, key) => releaseMedicine(db, key, id, r));
}
