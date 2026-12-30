"use server";
// Siapkan & Serahkan actions (UX-10, PR-18; T-065): Petakan Resep, Siapkan Bahan (+ Keluarkan), Siapkan Produk,
// Serahkan (seven checks), Cetak Etiket, Batalkan, and Keluarkan / Batalkan an open material request. Each refuses a form
// rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after a known answer: n;
// kept after an unknown outcome so a retry replays, and after a refusal before the database call) and lets the database decide authority.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { issuedToday } from "../../../modules/inventory/materials/issued";
import { cancelRequest, issueMaterials } from "../../../modules/inventory/materials/materials";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import {
  callToPharmacy, cancelDispensing, CHECKS, type Check, type DispensingDetail, getDispensing, handOver, mapRecipe, prepareDispensing, prepareMaterials, printLabel, type Receiver, RELATIONS,
} from "../../../modules/pharmacy/pharmacy";
import { COSMETIC_CHECKS, handOverCosmetic } from "../../../modules/pharmacy/cosmetics";
import { type Release, releaseMedicine, settleDecline } from "../../../modules/pharmacy/product-bill";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { known } from "../kasir/retry";
import { amount } from "../ruang/sisa/labels";
import { batchLine, BLOCKER_LABEL } from "./labels";
import { RX_REASON } from "./rx-reasons";
import { byLockOrder, samePatient } from "./together";
import { QTY_HINT, qtyField } from "../../../modules/import/sheet";

export type PharmacyFormState = { fields?: Record<string, string>; error?: string; ok?: string; n?: number };

const QTY = /^\d{1,10}(\.\d{1,4})?$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran Anda tidak dapat melakukan ini di Apotek.",
  ERR_NOT_FOUND: "Data tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Data sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_STOCK_INSUFFICIENT: "Stok layak pakai di depot ini tidak cukup.",
  ERR_STOCK_UNFIT: "Batch ini kedaluwarsa, ditarik, atau ditahan karena karantina atau suhu menyimpang. Pilih batch lain.",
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
  release: "Tulis alasannya, 3 sampai 300 huruf.",
  release_medicine_only: "Hanya obat dari resep yang bisa diserahkan sebelum dibayar.",
  release_not_needed: "Obat ini tidak menunggu pembayaran. Muat ulang halaman, lalu serahkan seperti biasa.",
  release_visit_only: "Obat ini punya tagihan sendiri. Obat bisa diserahkan setelah tagihannya dibayar.",
  already_released: "Obat ini sudah diizinkan diserahkan sebelum dibayar. Muat ulang halaman.",
  product_already_invoiced: "Obat ini sudah ditagih, jadi tidak bisa digratiskan. Kembalikan uangnya lewat tagihannya di Kasir.",
  "complaint not found": "Keluhan atau insiden tidak ditemukan untuk pasien ini. Muat ulang halaman.",
  visit_closed: "Kunjungan ini sudah ditutup.",
  "dispensing handed": "Obat ini sudah diserahkan.",
  "dispensing cancelled": "Penyerahan obat ini sudah dibatalkan.",
  no_ticket_today: "Pasien ini tidak punya nomor antrean hari ini.",
  ticket_done: "Kunjungan pasien ini sudah selesai.",
  pharmacy_room_only: "Pilih ruang apotek di cabang ini.",
  nothing_ready: "Belum ada yang siap diserahkan untuk pasien ini.",
  checks_incomplete: "Centang semua cek, atau tulis catatan pengecualian, paling sedikit 3 huruf, untuk cek yang tidak dicentang.",
  label_not_printed: "Cetak etiketnya sebelum menyerahkan. Racikan yang dibuat ulang perlu etiket baru.",
  label_other_kind: "Etiket yang sudah dicetak tidak cocok dengan cara pakainya. Cetak ulang etiketnya dan ganti yang lama.",
  use_required: "Jawab dulu apakah obat ini dioles atau diminum, lalu cetak etiketnya.",
  "request issued": "Permintaan ini sudah dikeluarkan.",
  "request cancelled": "Permintaan ini sudah dibatalkan.",
  "request prepared": "Permintaan ini dibuat dari Siapkan Bahan, jadi tidak bisa dibatalkan. Apoteker mengeluarkan bahannya.",
  "a lapsed vial is open": "Di ruang tujuan masih ada vial terbuka dari batch yang sama yang sudah lewat batas pakai atau menunggu dibuang. Selesaikan Buang Sisa Vial itu dulu.",
  "source depot": "Pilih depot asal selain depot ruang tujuan, dan yang masih aktif.",
  "depot not found": "Depot asal tidak ditemukan di cabang ini. Muat ulang halaman.",
};
const next = (p: PharmacyFormState, s: PharmacyFormState): PharmacyFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-96 (the HYG-AUDIT-95 rule): a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep
// after an unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: PharmacyFormState, s: PharmacyFormState): PharmacyFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) return REASON[(e as { reason?: string }).reason ?? ""] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  return unsure("apotek", e);
};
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
  return x && `Dikeluarkan ke ${x.to}: ${x.lines.map((l) => `${l.name} · ${amount(Number(l.quantity), l.unit)} (batch ${l.batch_no})`).join(", ")}.`;
}
// What stops a product whose money is not at the clinic; a release without payment is no payment either.
const NO_MONEY = new Set<string | null>(["not_billed", "payment_unpaid", "partly_billed", "prescription_unsigned", "refund_pending", "refunded"]);
const paidFor = (d: DispensingDetail) => (d.state === "queued" || d.state === "prepared") && !d.release && !NO_MONEY.has(d.blocker);
async function dispensedText(db: Db, id: string, done: "prepared" | "handed") {
  const d = await getDispensing(db, id);
  const what = `${d.item.name} · ${amount(Number(d.quantity), d.item.unit)}`;
  const batches = (done === "handed" ? d.batches : d.suggestion) ?? [];
  const from = batches.length ? `, ${batchLine(batches, d.item.unit).replace(/^Batch/, "batch")}` : ""; // one batch: its quantity is the one just said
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
  return run(p, f, "Bahan sudah dihubungkan ke stok.", (db, key) => mapRecipe(db, key, version, row, { stockItemId: item, quantity: qty }));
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

// Cetak Etiket: records the print of each item (the browser prints the label view). More than one: all etiket of one patient (GW-3).
export async function labelAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const ids = [...new Set(f.getAll("dispensing").map(String))];
  if (ids.length === 0) return stay(p, { error: "Pilih minimal satu etiket." });
  if (ids.length > 50 || !ids.every((id) => UUID.test(id))) return stay(p, { error: COPY.ERR_NOT_FOUND });
  return run(p, f, "Etiket siap dicetak. Bila jendela cetak tidak terbuka, tekan Buka Dialog Cetak.", async (db, key) => {
    // each item counts its own prints: its key derives from the form's, also when it is the only one, so a retried press counts none twice
    for (const id of ids) await printLabel(db, `${key}:${id}`, id);
  });
}

// P19 (0328): somebody else than the patient takes it. Empty = the patient; one of the two alone is refused.
type Wrong = { error: string; fields: Record<string, string> };
const wrongAt = (field: string, error: string): Wrong => ({ error, fields: { [field]: error } });
function receiverOf(f: FormData): Receiver | null | Wrong {
  const [name, relation] = [str(f, "receiver"), str(f, "relation")];
  if (!name && !relation) return null;
  if (!(RELATIONS as readonly string[]).includes(relation)) return wrongAt("relation", "Pilih hubungan yang mengambil dengan pasien.");
  if (name.length < 2 || name.length > 120) return wrongAt("receiver", "Tulis nama yang mengambil, 2 sampai 120 huruf.");
  const reference = relation === "kurir" ? str(f, "reference") : "";
  if (reference && (reference.length < 3 || reference.length > 60)) return wrongAt("reference", "Nomor resi 3 sampai 60 karakter, atau kosongkan.");
  return { name, relation: relation as Receiver["relation"], reference: reference || null };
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
  if (missing && note.length < 3) return stay(p, wrongAt("note", REASON.checks_incomplete));
  const receiver = receiverOf(f);
  if (receiver && "error" in receiver) return stay(p, receiver);
  return run(p, f, "Diserahkan kepada pasien.", async (db, key) => {
    await handOver(db, key, id, { checks: Object.fromEntries(wanted.map((c) => [c, checks[c]])), exceptionNote: missing ? note : null, receiver });
    return dispensedText(db, id, "handed");
  });
}

// Serahkan Semua: all chosen ready items of one patient handed over in ONE transaction, each with its own checks and derived key.
// A refusal on any item rolls back all of them and names the item; an unknown outcome keeps the key so a retry replays once.
export async function handOverTogetherAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const ids = [...new Set(f.getAll("dispensing").map(String).filter(Boolean))];
  if (ids.length === 0 || ids.length > 50 || !ids.every((id) => UUID.test(id))) {
    return stay(p, { error: "Pilih minimal satu barang." });
  }
  const checksById = new Map<string, Partial<Record<Check, boolean>>>();
  for (const id of ids) {
    const asked = str(f, `asked:${id}`).split(" ").filter(Boolean);
    if (asked.length === 0 || !asked.every((c): c is Check => (CHECKS as readonly string[]).includes(c))) {
      return stay(p, { error: "Centang semua cek pada barang yang diserahkan." });
    }
    if (asked.some((c) => str(f, `c:${id}:${c}`) !== "on")) {
      return stay(p, { error: "Centang semua cek pada barang yang diserahkan." });
    }
    checksById.set(id, Object.fromEntries(asked.map((c) => [c, true])));
  }
  const receiver = receiverOf(f);
  if (receiver && "error" in receiver) return stay(p, receiver);
  let failedName: string | null = null;
  const s = await run(p, f, "Diserahkan kepada pasien.", async (db, key) => {
    const details: DispensingDetail[] = [];
    for (const id of ids) details.push(await getDispensing(db, id));
    const same = samePatient(details[0]);
    if (!details.every(same)) throw new CommandError("ERR_NOT_FOUND");
    const ordered = [...details].sort(byLockOrder);
    for (const d of ordered) {
      try {
        await handOver(db, `${key}:${d.id}`, d.id, { checks: checksById.get(d.id)!, exceptionNote: null, receiver });
      } catch (e) {
        if (e instanceof CommandError) failedName = d.item.name;
        throw e;
      }
    }
    return `Diserahkan kepada pasien: ${ordered.map((d) => `${d.item.name} · ${amount(Number(d.quantity), d.item.unit)}`).join(", ")}.`;
  });
  if (failedName && s.error) return { ...s, error: `Belum ada yang diserahkan. ${failedName}: ${s.error}` };
  return s;
}

// Panggil ke Apotek (GW-6): the number of who has something ready, to the pharmacy room; calling again repeats it on the screen.
export async function callAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const [visit, room] = [str(f, "visit"), str(f, "room")];
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (!UUID.test(room)) return stay(p, { error: "Pilih ruang apoteknya." });
  return run(p, f, "Dipanggil.", async (db, key) => { await callToPharmacy(db, key, visit, room); });
}

// Serahkan Produk (P3B, 0328): a paid cosmetic without a prescription, by the front office or the doctor. Four checks, no exception: that is the pharmacist's.
export async function handOverCosmeticAction(p: PharmacyFormState, f: FormData): Promise<PharmacyFormState> {
  const id = str(f, "dispensing");
  if (!UUID.test(id)) return stay(p, { error: COPY.ERR_NOT_FOUND });
  if (COSMETIC_CHECKS.some((c) => str(f, `c:${c}`) !== "on")) return stay(p, { error: "Centang semua cek dulu. Bila ada yang tidak bisa dicentang, minta apoteker atau dokter." });
  const receiver = receiverOf(f);
  if (receiver && "error" in receiver) return stay(p, receiver);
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
