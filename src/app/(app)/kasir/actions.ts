"use server";
// Kasir actions (UX-12; T-072): Buat Tagihan (visit, addition, package), Jual Cepat (counter), Terima (split tender), Ajukan Void,
// Izinkan Mulai (addition), Biaya Konsultasi, DP Booking, Atribusi BC, Kirim Tagihan WhatsApp (HYG-AUDIT-2 R3 cashier). Each
// refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after
// every answer: n), and lets the database decide authority, the methods in force and the allocation.
import { parseWhole } from "../../../modules/settings/spec";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { releaseAddition } from "../../../modules/cashier/additions/additions";
import { chargeConsultationFee, exemptConsultationFee, type Exemption } from "../../../modules/cashier/consultation/consultation";
import { receiveDeposit, refundDepositForClinic } from "../../../modules/cashier/deposits/deposits";
import {
  cancelChargeOnce, issueKasirInvoice, openKasirInvoice, pollChargeOnce, receivePayment, requestVoid, TENDER_METHODS, type KasirLine, type Tender, type TenderMethod,
} from "../../../modules/cashier/kasir/kasir";
import { attributeSale } from "../../../modules/commission/commission";
import { sendWhatsappBill } from "../../../modules/messaging/outbound/outbound";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { searchPatients, type PatientHit } from "../../../modules/packages/packages";
import { createCharge } from "../../../modules/payments/payments";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { rp } from "./labels";
import { known } from "./retry";

// fields: the refused input's name -> its message (FormNotice and Field; the same refusal, located)
export type KasirFormState = { error?: string; ok?: string; n?: number; id?: string; receipt?: string; change?: number; fields?: Record<string, string> };
export type FindState = { error?: string; n?: number; q?: string; hits?: PatientHit[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONEY = /^\d{1,13}$/;
const QRIS_REF = /^[A-Za-z0-9][A-Za-z0-9_./-]{5,59}$/; // the 0161 payments_qris_manual_check format
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Peran ini tidak dapat melakukan aksi kasir ini.",
  ERR_NOT_FOUND: "Tagihan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Tagihan sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Periksa kembali isian.",
  ERR_TENANT_SUSPENDED: "Kasir klinik sedang tidak dapat dipakai.",
  ERR_IDEMPOTENCY_CONFLICT: "Isian ini sudah dikirim dengan isi lain. Muat ulang halaman.",
  ERR_GATE_CLOSED: "PPN belum dapat dihitung: saran pajak belum disetujui. Owner dapat melengkapinya di Kepatuhan.",
  ERR_NOT_AVAILABLE: "Metode bayar ini belum tersedia.",
  ERR_BALANCE_INSUFFICIENT: "Saldo pasien tidak cukup untuk jumlah ini.",
  ERR_MIN_DP_NOT_MET: "Pembayaran pertama paket belum mencapai DP minimal.",
};
const REASON: Record<string, string> = {
  overpayment: "Jumlah melebihi sisa tagihan.",
  void_pending: "Tagihan sedang diajukan void. Tunggu keputusan di Persetujuan.",
  invoice_paid: "Sudah ada pembayaran — gunakan refund.",
  visit_already_invoiced: "Kunjungan ini sudah punya tagihan.",
  visit_closed: "Kunjungan sudah ditutup.",
  counter_products_only: "Jual Cepat hanya untuk produk.",
  special_item: "Produk ini tidak dijual bebas (daftar khusus apotek).",
  product_without_stock_item: "Produk ini belum punya item stok. Apoteker dapat menambahkannya di Stok.",
  payment_port: "QRIS dan Link Bayar belum bisa dipakai: pembayaran online belum diaktifkan.",
  balance: "Pasien ini belum punya saldo.",
  insufficient: "Saldo pasien tidak cukup untuk jumlah ini.",
  method_disabled: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  qris_reference: "Isi nomor referensi QRIS (RRN atau ID transaksi dari aplikasi bank/e-wallet), 6–60 huruf atau angka.",
  qris_reference_used: "Nomor referensi QRIS ini sudah tercatat untuk pembayaran lain. Periksa lagi di aplikasi bank/e-wallet.",
  patient_merged: "Pasien ini sudah digabung. Pilih rekam utama.",
  reason: "Tulis alasan void (3–500 karakter).",
  discount: "Diskon melebihi harga.",
  selection_item_or_quantity: "Produk pilihan pasien ditagih dengan jumlah yang dipilih. Muat ulang halaman.",
  selection_already_invoiced: "Produk pilihan ini sudah ditagih. Muat ulang halaman.",
  selection_link: "Produk pilihan hanya ditagih di tagihan kunjungan.",
  selection_link_repeated: "Produk pilihan yang sama tercantum dua kali. Muat ulang halaman.",
  "selection item not found": "Produk pilihan tidak ditemukan di kunjungan ini. Muat ulang halaman.",
  "only the owner may decide this void": "Hanya owner yang dapat memutuskan void ini.",
  "charge pending": "Tagihan QRIS/VA/Link sudah berubah. Muat ulang halaman.",
  mock_in_production: "Simulasi tidak tersedia di produksi.",
  // E1-05 Tindakan Tambahan (T-074)
  addition_on_visit_only: "Tindakan tambahan hanya ditagih di tagihan kunjungannya.",
  addition_item_or_quantity: "Tindakan tambahan ditagih dengan item dan jumlah yang disetujui dokter. Muat ulang halaman.",
  addition_already_invoiced: "Tindakan tambahan ini sudah ditagih. Muat ulang halaman.",
  mixed_addition_lines: "Tagihan tindakan tambahan tidak boleh dicampur item lain.",
  "an addition is billed once": "Tindakan tambahan yang sama tercantum dua kali. Muat ulang halaman.",
  "addition not found": "Tindakan tambahan tidak ditemukan di kunjungan ini. Muat ulang halaman.",
  addition_already_released: "Tindakan tambahan ini sudah diizinkan mulai.",
  consent_not_active: "Persetujuan tindakan pasien belum aktif untuk rencana ini.",
  plan_not_active: "Rencana perawatan sudah tidak aktif.",
  collector: "Pilih penanggung jawab penagihan (FO/kasir atau manajer cabang ini).",
  unbilled_addition: "Ada tindakan tambahan yang sudah dikerjakan tetapi belum ditagih. Buat tagihannya di bagian Tindakan Tambahan.",
  // E1-01 paket (T-076)
  package_invoice: "Paket dijual sendiri: satu paket, jumlah 1, atas nama pasien, tanpa kunjungan.",
  package_empty: "Paket ini belum punya isi. Owner atau admin pusat dapat melengkapinya di Isi Paket.",
  package_service_price: "Harga layanan di paket ini belum lengkap di cabang ini.",
  min_dp: "Pembayaran pertama paket belum mencapai DP minimal.",
  // E1-02 diskon manual (T-080) dan kode promo (T-081)
  discount_pending: "Diskon menunggu persetujuan. Baris itu belum bisa dibayar.",
  promo: "Kode promo tidak dikenal.",
  promo_and_discount: "Satu baris hanya boleh diskon manual atau kode promo, tidak keduanya.",
  promo_inactive: "Kode promo tidak aktif.",
  promo_outside_period: "Kode promo di luar masa berlakunya.",
  promo_exhausted: "Kuota kode promo sudah habis.",
  promo_branch: "Kode promo tidak berlaku di cabang ini.",
  promo_item: "Kode promo tidak berlaku untuk item ini.",
  "promo item or branch": "Kode promo tidak berlaku untuk item atau cabang ini.",
  promo_patient_limit: "Pasien ini sudah memakai kode promo ini sebanyak batasnya.",
  promo_terms: "Syarat kode promo belum terpenuhi.",
  "promo codes are not available now": "Kode promo sedang tidak dapat dipakai.",
  // E1-10 DP booking (T-077)
  deposit_off: "DP booking tidak aktif untuk layanan atau cabang ini.",
  deposit_exists: "Janji ini sudah punya DP.",
  clinic_cause: "Refund DP karena kendala klinik hanya oleh manajer cabang atau owner.",
  deposit_decided: "DP ini sudah diputuskan (dipakai, dipindah, hangus, atau dikembalikan). Muat ulang halaman.",
  not_scheduled: "Janji ini tidak lagi terjadwal.",
  hold_expired: "Waktu tahan janji sudah habis. Buat janji baru.",
  cash_tendered: "Uang diterima kurang dari jumlah DP.",
  deposit: "Periksa metode dan rincian DP.",
  refund: "Pilih metode refund dan tulis alasan (3–500 karakter).",
  "appointment not found": "Janji tidak ditemukan di cabang ini. Muat ulang halaman.",
  "deposit not found": "DP tidak ditemukan di cabang ini. Muat ulang halaman.",
  // E1-08 biaya konsultasi (T-079)
  consultation_fee_unset: "Biaya konsultasi belum diatur di Pengaturan.",
  fee_already_charged: "Biaya konsultasi kunjungan ini sudah ditagih.",
  fee_decided: "Biaya konsultasi kunjungan ini sudah diputuskan.",
  not_a_consultation: "Kunjungan ini bukan kunjungan konsultasi.",
  purchase_on_visit: "Pasien membeli di kunjungan ini, jadi biaya konsultasi tidak ditagih.",
  no_control: "Tidak ada jadwal kontrol gratis yang berlaku untuk kunjungan ini.",
  control: "Pilih jadwal kontrol gratis yang berlaku.",
  complaint_used: "Keluhan ini sudah dipakai untuk membebaskan biaya konsultasi.",
  "complaint not found": "Keluhan tidak ditemukan. Periksa kembali.",
  "control not found": "Jadwal kontrol tidak ditemukan.",
  // E1-17 atribusi BC (T-087)
  not_a_bc: "Pilih staf BC.",
  attribution: "Pilih BC penutup atau BC pendamping.",
  invoice_not_issued: "Atribusi hanya untuk tagihan yang sudah diterbitkan.",
  "invoice not found": "Tagihan tidak ditemukan di cabang ini. Muat ulang halaman.",
  // E1-04 Kirim Tagihan WhatsApp (T-094)
  nothing_unpaid: "Tidak ada tagihan kunjungan yang belum dibayar.",
  bill_template_missing: "Templat WhatsApp tagihan belum disetujui. Owner dapat mengajukannya di Integrasi › WhatsApp.",
  "the tenant cannot send a bill now": "Klinik sedang tidak dapat mengirim pesan.",
};
const str = (f: FormData, k: string) => (typeof f.get(k) === "string" ? (f.get(k) as string).trim() : "");
// Whole rupiah only ("12.500", "Rp 1.250.000"); "12.50" or "1,5" is refused, never read as 1250 (DEC-145 review K1).
const money = (s: string) => { const t = s.trim().replace(/^Rp\s*/i, ""); if (t === "") return ""; const v = parseWhole(t, true); return typeof v === "number" ? String(v) : "invalid"; };
const next = (p: KasirFormState, s: KasirFormState): KasirFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: KasirFormState, s: KasirFormState): KasirFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Klinik belum boleh menerima data pasien sungguhan (persyaratan go-live belum lengkap).";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? REASON[r.replace(/^.*: /, "")] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  console.error("kasir: action failed", { error: e instanceof Error ? e.name : "unknown" });
  return "Perubahan belum pasti tersimpan. Muat ulang untuk melihat keadaannya.";
};
type Db = Parameters<Parameters<typeof withTenantContext>[2]>[0];
async function run<R>(p: KasirFormState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => KasirFormState): Promise<KasirFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, (db) => fn(db, key));
  } catch (e) {
    // An unknown outcome (not a domain refusal) may have committed: keep n so the form keeps its key and a retry replays
    // instead of posting twice (HYG-AUDIT-2 review MINOR-4). Known answers rotate the key as before.
    if (!known(e)) return { ...p, error: message(e), ok: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/kasir", "layout");
  return next(p, done(r));
}
const branchOf = (f: FormData) => (UUID.test(str(f, "branch")) ? str(f, "branch") : null);

// Lines arrive as item:<n>, qty:<n> and, for a visit selection product billed at its exact quantity, sel:<n>; an approved addition
// carries plan:<n> (E1-05, its own all-addition tagihan); an optional manual discount disc:<n> (rupiah, E1-02, SET-12 limits and
// the PR-72 approval decided by the server) or promo code promo:<n> (E1-02, PR-77). 1–20 rows; a removed row is absent. The server
// checks every link (tenant, branch, visit, item, exact quantity, one live line) — T-105 G-Q4 S1, T-074, T-080, T-081.
const PROMO = /^[A-Z0-9-]{3,32}$/;
function lines(f: FormData): KasirLine[] | string | null {
  const out: KasirLine[] = [];
  for (let i = 0; i < 40; i++) {
    const item = str(f, `item:${i}`);
    if (!item) continue;
    const q = str(f, `qty:${i}`);
    const sel = str(f, `sel:${i}`);
    const plan = str(f, `plan:${i}`);
    const disc = money(str(f, `disc:${i}`));
    const promo = str(f, `promo:${i}`).toUpperCase();
    if (!UUID.test(item) || !/^\d{1,5}$/.test(q) || Number(q) < 1 || (sel && !UUID.test(sel)) || (plan && !UUID.test(plan))) return null;
    if (disc && !MONEY.test(disc)) return "Isi diskon dalam rupiah.";
    if (promo && !PROMO.test(promo)) return "Kode promo 3–32 huruf besar, angka, atau tanda hubung.";
    if (promo && Number(disc || 0) > 0) return REASON.promo_and_discount;
    out.push({ itemId: item, quantity: Number(q), ...(sel ? { selectionItemId: sel } : {}), ...(plan ? { planItemId: plan } : {}),
      ...(Number(disc || 0) > 0 ? { discount: Number(disc) } : {}), ...(promo ? { promoCode: promo } : {}) });
  }
  return out.length ? out : null;
}

// ── Buat Tagihan (visit or addition), Jual Cepat (counter) and Jual Paket (E1-01: patient, no visit, not counter): open a draft
// and issue it in one step (keys derived from the form's one key). A package sale may name its closing BC (E1-17) in the same step.
export async function issueAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const ls = lines(f);
  if (typeof ls === "string") return stay(p, { error: ls });
  if (!ls) return stay(p, { error: "Pilih item dan jumlah (bilangan bulat ≥ 1)." });
  const visit = str(f, "visit");
  const patient = str(f, "patient");
  const pkg = str(f, "sale") === "package";
  const closing = str(f, "closing_bc");
  const counter = !visit && !pkg;
  if (visit && (!UUID.test(visit) || !UUID.test(patient))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (patient && !UUID.test(patient)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (pkg && (visit || !patient || ls.length !== 1 || ls[0].quantity !== 1)) return stay(p, { error: REASON.package_invoice });
  if (closing && (!pkg || !UUID.test(closing))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, async (db, key) => {
    const { invoiceId } = await openKasirInvoice(db, key, { branchId: branchOf(f), patientId: patient || null, visitId: visit || null, counter });
    const r = await issueKasirInvoice(db, `${key}:i`, invoiceId, ls);
    if (closing) await attributeSale(db, `${key}:a`, r.invoice_id, { closingBcId: closing });
    return r;
  }, (r) => ({
    ok: `Tagihan ${r.number} diterbitkan.${r.discount_pending ? " Diskon menunggu persetujuan: baris itu belum bisa dibayar." : ""}`, id: r.invoice_id,
  }));
}

// ── Terima: tenders arrive as m:<n>, a:<n>, t:<n> (cash tendered), d:<n>:<field> ─────────────────────────────────────
export async function receiveAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  if (!UUID.test(invoice)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const refuse = (error: string, field: string | null) => stay(p, { error, ...(field ? { fields: { [field]: error } } : {}) });
  const tenders: Tender[] = [];
  for (let i = 0; i < 6; i++) {
    const m = str(f, `m:${i}`) as TenderMethod;
    if (!m) continue;
    const a = money(str(f, `a:${i}`));
    const listed = (TENDER_METHODS as readonly string[]).includes(m);
    if (!listed || !MONEY.test(a) || Number(a) < 1) return refuse("Isi jumlah setiap metode dalam rupiah.", listed ? `a:${i}` : null);
    const t: Tender = { method: m, amount: Number(a) };
    if (m === "cash") {
      const c = money(str(f, `t:${i}`)) || a;
      if (!MONEY.test(c) || Number(c) < Number(a)) return refuse("Uang diterima kurang dari jumlah tunai.", `t:${i}`);
      t.cashTendered = Number(c);
    }
    if (m === "edc" || m === "transfer") {
      const d: NonNullable<Tender["details"]> = {};
      for (const k of ["card_type", "bank", "trace", "approval_code", "reference"] as const) {
        const v = str(f, `d:${i}:${k}`);
        if (v) d[k] = v.slice(0, 60);
      }
      if (Object.keys(d).length) t.details = d;
    }
    // HYG-AUDIT-35: manual QRIS needs the reference shown in the merchant app (spaces removed; the database checks the format and
    // that the tenant never used it before).
    if (m === "qris_manual") {
      const ref = str(f, `d:${i}:reference`).replace(/\s+/g, "");
      if (!QRIS_REF.test(ref)) return refuse(REASON.qris_reference, `d:${i}:reference`);
      t.details = { reference: ref };
    }
    tenders.push(t);
  }
  if (!tenders.length) return stay(p, { error: "Pilih metode bayar." });
  if (tenders.filter((t) => t.method === "cash").length > 1) return stay(p, { error: "Tunai cukup satu baris." });
  return run(p, f, (db, key) => receivePayment(db, key, invoice, tenders), (r) => ({ ok: `Pembayaran diterima. Struk ${r.number}.`, receipt: r.receipt_id, change: r.change }));
}

// ── Ajukan Void ──────────────────────────────────────────────────────────────────────────────────────────────────────
export async function voidAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  const reason = str(f, "reason");
  if (!UUID.test(invoice)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => requestVoid(db, key, invoice, reason), () => ({ ok: "Void diajukan. Menunggu persetujuan di Persetujuan." }));
}

// ── Pembayaran Online (T-073): create a QRIS/VA/Link charge, Cek Status, Batalkan ───────────────────────────────────
const SETTLED: Record<string, string> = {
  applied: "Pembayaran online diterima.",
  flagged: "Pembayaran online diterima tetapi perlu ditinjau (masuk saldo pasien setelah saldo aktif).",
  duplicate: "Belum ada perubahan status pembayaran.",
  rejected_amount: "Jumlah dari penyedia pembayaran tidak sama dengan tagihan. Ditolak dan dicatat.",
};
const CHANNEL: Record<string, string> = { qris: "QRIS", va: "VA", payment_link: "Link Bayar" };
export async function chargeAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  const channel = str(f, "channel");
  if (!UUID.test(invoice) || !["qris", "va", "payment_link"].includes(channel)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => createCharge(db, key, invoice, { channel: channel as "qris" | "va" | "payment_link" }),
    (r) => ({ ok: r.reused ? `Tagihan ${CHANNEL[channel]} yang masih menunggu ditampilkan.` : `Tagihan ${CHANNEL[channel]} dibuat. Menunggu pembayaran.` }));
}
export async function pollAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const charge = str(f, "charge");
  if (!UUID.test(charge)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => pollChargeOnce(db, key, charge), (r) => ({ ok: SETTLED[r.outcome] ?? SETTLED.duplicate }));
}
export async function cancelChargeAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const charge = str(f, "charge");
  if (!UUID.test(charge)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, async (db, key) => { await cancelChargeOnce(db, key, charge); return null; }, () => ({ ok: "Tagihan QRIS/VA/Link dibatalkan." }));
}

// ── Cari pasien (Jual Cepat's optional patient; Paket & Saldo beneficiaries): a read through the Kasir patient search
// (package_patient_search: the Kasir readers, branch roles at their active branch). A POST, so no name lands in a URL.
export async function findPatientAction(p: FindState, f: FormData): Promise<FindState> {
  const q = str(f, "q").slice(0, 80);
  const done = (s: FindState): FindState => ({ ...s, n: (p.n ?? 0) + 1 });
  if (q.length < 2) return done({ error: "Tulis minimal 2 huruf nama atau No. RM.", q });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return done({ error: COPY.ERR_FORBIDDEN, q });
  if (staleContext(f, rc.active.context)) return done({ error: STALE_CONTEXT, q });
  try {
    const hits = (await withTenantContext(await appPool(), rc.active.context, (db) => searchPatients(db, q))) as PatientHit[];
    return done({ hits: hits.slice(0, 20), q });
  } catch (e) {
    return done({ error: message(e), q });
  }
}


// ── HYG-AUDIT-2 R3 cashier ─────────────────────────────────────────────────────────────────────────────────────────────

// E1-05 Izinkan Mulai Sebelum Bayar (PR-15, BILL-22): FO/cashier or a manager releases an approved addition, naming the staff
// accountable for collecting (addition_release checks role, branch, agreement and collector).
export async function releaseAdditionAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const plan = str(f, "plan");
  const collector = str(f, "collector");
  if (!UUID.test(plan)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!UUID.test(collector)) return stay(p, { error: REASON.collector });
  return run(p, f, (db, key) => releaseAddition(db, key, plan, collector), () => ({ ok: "Tindakan tambahan boleh dimulai sebelum bayar." }));
}

// E1-08 Biaya Konsultasi (PR-12, BILL-4): Tagih (the visit's consultation tagihan at SET-6, then the ordinary Terima) or Bebaskan
// (a valid free control or a kontrol_gratis complaint).
export async function chargeConsultationAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => chargeConsultationFee(db, key, visit), (r) => ({ ok: `Tagihan konsultasi ${r.number} diterbitkan.`, id: r.invoice_id }));
}
export async function exemptConsultationAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const visit = str(f, "visit");
  const waiver = str(f, "waiver");
  const ref = str(f, "ref");
  if (!UUID.test(visit) || (waiver !== "control" && waiver !== "complaint")) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!UUID.test(ref)) return stay(p, { error: waiver === "control" ? REASON.control : "Isi nomor keluhan kontrol gratis." });
  const x: Exemption = waiver === "control" ? { waiver, controlId: ref } : { waiver, complaintTaskId: ref };
  return run(p, f, (db, key) => exemptConsultationFee(db, key, visit, x), () => ({ ok: "Biaya konsultasi dibebaskan." }));
}

// E1-10 DP booking (PR-22, BILL-13): Terima DP for a scheduled appointment (the amount is the service's DP, decided by the server;
// a KW receipt), and Refund DP for a clinic cause (cancels the appointment when still scheduled). Applying a held DP happens at
// the visit tagihan's issue (deposits.ts), shown on that tagihan.
const DEP_METHODS = ["cash", "edc", "transfer"] as const;
export async function receiveDepositAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const appt = str(f, "appointment");
  const method = str(f, "method") as (typeof DEP_METHODS)[number];
  if (!UUID.test(appt) || !DEP_METHODS.includes(method)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const amount = Number(str(f, "amount"));
  let cashTendered: number | undefined;
  if (method === "cash") {
    const t = money(str(f, "tendered")) || String(amount);
    if (!MONEY.test(t) || !Number.isSafeInteger(amount) || Number(t) < amount) return stay(p, { error: REASON.cash_tendered });
    cashTendered = Number(t);
  }
  const details: Record<string, string> = {};
  for (const k of ["bank", "reference"] as const) {
    const v = str(f, k);
    if (v && method !== "cash") details[k] = v.slice(0, 60);
  }
  return run(p, f, (db, key) => receiveDeposit(db, key, appt, { method, ...(cashTendered !== undefined ? { cashTendered } : {}), ...(Object.keys(details).length ? { details } : {}) }),
    (r) => ({ ok: r.change > 0 ? `DP diterima. Struk ${r.number}. Kembalian ${rp(r.change)}.` : `DP diterima. Struk ${r.number}.`, receipt: r.receipt_id, change: r.change }));
}
export async function refundDepositAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const deposit = str(f, "deposit");
  const method = str(f, "method") as (typeof DEP_METHODS)[number];
  const reason = str(f, "reason");
  if (!UUID.test(deposit) || !DEP_METHODS.includes(method)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3 || reason.length > 500) return stay(p, { error: REASON.refund });
  const details: { bank?: string; reference?: string } = {};
  for (const k of ["bank", "reference"] as const) {
    const v = str(f, k);
    if (v && method !== "cash") details[k] = v.slice(0, 60);
  }
  return run(p, f, (db, key) => refundDepositForClinic(db, key, deposit, { method, reason, ...(Object.keys(details).length ? { details } : {}) }),
    () => ({ ok: "DP dikembalikan ke pasien. Janjinya dibatalkan oleh klinik." }));
}

// E1-17 Atribusi BC (PR-23, BILL-15/16, DEC-099 (2)): set the closing/guiding BC of a non-counter tagihan; replacing a set BC needs a
// reason and waits in Persetujuan (attribution_correction).
export async function attributeAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  const closing = str(f, "closing_bc");
  const guiding = str(f, "guiding_bc");
  const reason = str(f, "reason");
  if (!UUID.test(invoice) || (closing && !UUID.test(closing)) || (guiding && !UUID.test(guiding))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!closing && !guiding) return stay(p, { error: REASON.attribution });
  if (reason && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan koreksi (3–500 karakter)." });
  const out = await run(p, f, (db, key) => attributeSale(db, key, invoice, { closingBcId: closing || null, guidingBcId: guiding || null, reason: reason || null }),
    (r) => ({ ok: r.state === "pending_approval" ? "Koreksi atribusi diajukan. Menunggu persetujuan di Persetujuan." : "Atribusi BC disimpan." }));
  // replacing a set BC without a reason: the server's 'reason' refusal, said for this form (not the void copy)
  return out.error === REASON.reason ? { ...out, error: "Mengganti BC yang sudah tercatat perlu alasan koreksi (3–500 karakter)." } : out;
}

// E1-04 Kirim Tagihan WhatsApp (PR-15, UX-12/UX-14): queues the visit's unpaid bill as the approved utility template (ids only;
// consent, budget and the suspended-tenant hold are applied at dispatch, which sends through the mock port — DEC-082).
export async function billAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => sendWhatsappBill(db, key, visit), () => ({ ok: "Tagihan masuk antrean WhatsApp. Terkirim bila pasien setuju menerima pesan." }));
}
