"use server";
// Kasir actions (UX-12; T-072): Buat Tagihan (visit, addition, package), Jual Cepat (counter), Terima (split tender), Ajukan Void,
// Izinkan Mulai (addition), Biaya Konsultasi, DP Booking, Atribusi BC, Kirim Tagihan WhatsApp (HYG-AUDIT-2 R3 cashier). Each
// refuses a form rendered in another context first (HYG-009 B2-1), carries the form's idempotency key (rotated after
// every answer: n), and lets the database decide authority, the methods in force and the allocation.
import { parseWhole } from "../../../modules/settings/spec";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { type Db, withTenantContext } from "../../../db/rls/context";
import { CommandError } from "../../../lib/command";
import { str, UUID } from "../../../lib/form";
import { CLINIC_CLOSED, clinicClosed, SENT_BEFORE } from "../../../lib/refusal-text";
import { unsure } from "../../../lib/unsure";
import { whatsappSending } from "../../../lib/sending";
import { releaseAddition } from "../../../modules/cashier/additions/additions";
import { chargeConsultationFee, exemptConsultationFee, type Exemption } from "../../../modules/cashier/consultation/consultation";
import { type ColleagueDrawer, type OpenedShift, type TakenFloat, withTakenFloat } from "../../../modules/accounting/cash/cash";
import { receiveDeposit, refundDepositForClinic } from "../../../modules/cashier/deposits/deposits";
import {
  cancelChargeOnce, issueKasirInvoice, openKasirInvoice, pollChargeOnce, receivePayment, requestVoid, TENDER_METHODS, type KasirLine, type Tender, type TenderMethod,
} from "../../../modules/cashier/kasir/kasir";
import { patientPackages } from "../../../modules/packages/packages";
import { addWaits, closeWait, freeStock, type Short, shortOf } from "../../../modules/inventory/free";
import { declineProduct, withdrawDecline } from "../../../modules/pharmacy/product-bill";
import { linkRequestBill, type RequestBill, requestBills } from "../../../modules/crm/patient-page/links";
import { attributeSale } from "../../../modules/commission/commission";
import { sendWhatsappBill } from "../../../modules/messaging/outbound/outbound";
import { STALE_CONTEXT, staleContext } from "../../../modules/org/context/context";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { searchPatients, type PatientHit } from "../../../modules/packages/packages";
import { createCharge } from "../../../modules/payments/payments";
import { cardDetails, instalmentOf, PAYLATER_PROVIDERS, PAYLATER_REF, QRIS_REF, VOUCHER_CODE } from "../../../modules/cashier/kasir/tender";
import { chooseMachines } from "../../../modules/cashier/machines/machines";
import { machineOf, seqOf } from "../../../modules/cashier/machines/model";
import { takeOffPromo } from "../../../modules/promo/offers";
import { GoLiveBlockedError } from "../../../modules/vendor/profile/profile";
import { type DiscountWhy, isReason } from "../../../modules/cashier/discounts/reasons";
import { DP_DRAWER_SHORT, rp, TENDER_REASON } from "./labels";
import { askDrawer, type Door, DRAWER_REASON, drawerAnswer, type DrawerState, forgetDrawer, paidInto, rememberDrawer } from "./drawer";
import { known } from "./retry";

// fields: the refused input's name -> its message (FormNotice and Field; the same refusal, located)
export type KasirFormState = DrawerState & { error?: string; /** a refusal about the balance: the bill as the page showed it at the press, so the refusal can leave with it */ at?: string; ok?: string; n?: number; id?: string; receipt?: string; change?: number; taken?: TakenFloat | null; /** a shift this payment opened in the person's name */ opened?: OpenedShift | null; fields?: Record<string, string>; bill?: string; /** what is not there (GF-1): asked once before the bill */ short?: ShortLine[];
  /** the request of the Halaman Pasien has a bill in force (0656): asked before a second one. `later`: the answer already given about goods that are not there */ billed?: { bill: RequestBill; later: string } };
export type FindState = { error?: string; n?: number; q?: string; hits?: PatientHit[]; more?: boolean };

const MONEY = /^\d{1,13}$/;
const COPY: Record<string, string> = {
  ERR_FORBIDDEN: "Anda tidak memiliki akses untuk ini di Kasir. Minta kasir atau manajer cabang.",
  ERR_NOT_FOUND: "Tagihan tidak ditemukan di cabang ini. Muat ulang halaman.",
  ERR_VERSION_CONFLICT: "Tagihan sudah berubah. Muat ulang halaman.",
  ERR_INVALID_INPUT: "Ada isian yang belum benar. Periksa lagi.",
  ERR_TENANT_SUSPENDED: CLINIC_CLOSED,
  ERR_IDEMPOTENCY_CONFLICT: SENT_BEFORE,
  ERR_GATE_CLOSED: "PPN belum bisa dihitung karena aturannya belum disetujui. Minta Owner atau Keuangan menyelesaikannya di Kepatuhan.",
  ERR_NOT_AVAILABLE: "Metode bayar ini belum tersedia.",
  ERR_BALANCE_INSUFFICIENT: "Saldo pasien tidak cukup untuk jumlah ini.",
  ERR_MIN_DP_NOT_MET: "Pembayaran pertama paket belum mencapai DP minimal yang tertulis di atas.",
};
const REASON: Record<string, string> = {
  overpayment: "Jumlah melebihi yang bisa dibayar sekarang. Baris yang diskonnya masih menunggu persetujuan belum bisa dibayar.",
  deposit_vat: "Klinik PKP belum boleh menerima DP untuk layanan yang kena PPN. Aturan PPN atas DP belum disetujui di Kepatuhan. Terima pembayarannya setelah layanan ditagih.", // 0256
  "an approval for this subject is already pending or granted": "Ini sudah diajukan. Tunggu keputusannya di Persetujuan.",
  void_pending: "Pembatalan tagihan ini sedang diajukan. Tunggu keputusannya di Persetujuan.",
  invoice_paid: "Tagihan ini sudah punya pembayaran. Ajukan refund.",
  visit_already_invoiced: "Kunjungan ini sudah punya tagihan. Tagihan berikutnya hanya untuk produk dan obat.",
  // 0634
  rebill_refund_first: "Layanan atau produk ini masih punya refund yang belum selesai di kunjungan ini. Selesaikan atau tarik refund itu dulu di Piutang & Refund, lalu terbitkan tagihannya.",
  rebill_units_left: "Pasien masih punya layanan atau produk ini yang sudah dibayar dan belum diberikan. Berikan yang itu dulu, atau kembalikan uangnya lewat Ajukan Refund.",
  // P03: a product or medicine of the visit (0232)
  product_already_invoiced: "Produk atau obat ini sudah ditagih. Muat ulang halaman.",
  choice_withdrawn: "Pasien tidak jadi mengambil salah satu tindakan ini. Muat ulang halaman. Tekan Pilih Lagi dulu bila pasien jadi mengambilnya.",
  product_declined: "Item ini ditandai tidak diambil. Tekan Jadi Diambil dulu untuk menagihnya.",
  product_not_declined: "Tanda tidak diambil sudah dicabut. Muat ulang halaman.",
  product_handed: "Item ini sudah diserahkan ke pasien, jadi tidak bisa ditandai tidak diambil.",
  product_cancelled: "Item ini sudah dibatalkan apoteker atau ditanggung klinik. Muat ulang halaman.",
  product_waiting: "Jumlahnya lebih banyak dari yang dipilih pasien atau yang belum ditagih. Kurangi jumlahnya. Tambahannya dijual di Jual Cepat.",
  needs_prescription: "Produk ini perlu resep dokter, jadi tidak dijual di sini.", // P17
  product_incomplete: "Golongan atau nomor izin edar produk ini belum lengkap atau sudah berakhir. Minta apoteker melengkapinya di Golongan Produk.",
  medicine_free: "Obat tidak boleh digratiskan. Kurangi diskonnya. Obat untuk menangani keluhan digratiskan oleh apoteker di halaman penyerahan obat.",
  medicine_unclear: "Obat ini ada lebih dari satu di kunjungan ini: diresepkan dua kali, atau diresepkan dan juga dipilih pasien. Muat ulang halaman, lalu tagih dari daftar produk dan obat yang belum ditagih.", // 0642
  product_item_or_quantity: "Obat resep ditagih dengan jumlah di resep. Muat ulang halaman.",
  "product not found": "Produk atau obat ini tidak ditemukan di kunjungan ini. Muat ulang halaman.",
  visit_closed: "Kunjungan sudah ditutup.",
  session_reserved: "Tindakan ini memakai sesi paket. Lepas sesinya dulu jika pasien ingin membayar.",
  free_care: "Tindakan ini ditandai tanpa tagihan, jadi tidak ditagih. Bila pasien tetap membayar, minta dokter atau perawat mencabut tandanya dulu.",
  counter_products_only: "Jual Cepat hanya untuk produk.",
  // 0656: a sale for a request of the Halaman Pasien
  request_patient: "Pasien di tagihan ini bukan pasien yang meminta produknya. Pilih lagi pasien itu, atau buka Jual Cepat dari menu untuk penjualan lain.",
  request_billed: "Permintaan ini sudah punya tagihan. Buka Permintaan Pasien untuk melihatnya.",
  request_other: "Tagihan ini sudah tercatat untuk permintaan lain. Muat ulang halaman.",
  request_counter_only: "Permintaan produk hanya ditagih lewat Jual Cepat.",
  "product request not found": "Permintaan pasien ini tidak ditemukan di cabang ini. Buka lagi dari Permintaan Pasien.",
  special_item: "Produk ini ada di daftar khusus apotek, jadi tidak dijual bebas.",
  product_without_stock_item: "Produk ini belum punya item stok. Apoteker dapat menambahkannya di Stok.",
  payment_port: "QRIS dan Link Bayar belum bisa dipakai: pembayaran online belum diaktifkan.",
  balance: "Pasien ini belum punya saldo.",
  insufficient: "Saldo pasien tidak cukup untuk jumlah ini.",
  paid_from_balance: "DP ini dibayar dari saldo. Batalkan janjinya oleh klinik, lalu DP kembali ke saldo.",
  opening_to_balance: "DP dari data awal masuk ke saldo dulu. Batalkan janjinya oleh klinik, lalu cairkan saldonya.",
  correction_pending: "Koreksi metode pembayaran ini belum diputuskan. Tunggu keputusannya di Persetujuan, lalu kembalikan uangnya.",
  not_paid_in_cash: "DP ini tidak dibayar tunai. Kembalikan lewat transfer.",
  drawer_short: DP_DRAWER_SHORT,
  not_paid_by_card: "DP ini tidak dibayar dengan EDC. Pilih Tunai atau Transfer.",
  ...DRAWER_REASON,
  method_disabled: "Metode ini dimatikan di Pengaturan › Uang & Kasir.",
  ...TENDER_REASON,
  // q-market-3, 4 (tender_details)
  card_instalment: "Cicilan kartu hanya untuk kartu kredit di mesin EDC: 3, 6 atau 12 bulan.",
  patient_merged: "Pasien ini sudah digabung. Pilih rekam utama.",
  reason: "Tulis alasan pembatalan (3 sampai 500 huruf).",
  discount: "Diskon melebihi harga.",
  selection_item_or_quantity: "Produk pilihan pasien ditagih dengan jumlah yang dipilih. Muat ulang halaman.",
  selection_already_invoiced: "Produk pilihan ini sudah ditagih. Muat ulang halaman.",
  selection_link: "Produk pilihan hanya ditagih di tagihan kunjungan.",
  selection_link_repeated: "Produk pilihan yang sama tercantum dua kali. Muat ulang halaman.",
  "selection item not found": "Produk pilihan tidak ditemukan di kunjungan ini. Muat ulang halaman.",
  "only the owner may decide this void": "Hanya Owner yang dapat memutuskan pembatalan ini.",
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
  consent_not_active: "Persetujuan pasien untuk tindakan ini belum ada atau sudah tidak berlaku.",
  plan_not_active: "Rencana perawatan sudah tidak aktif.",
  collector: "Pilih siapa yang akan menagih: kasir atau manajer cabang ini.",
  unbilled_addition: "Ada tindakan tambahan yang sudah dikerjakan tetapi belum ditagih. Buat tagihannya di bagian Tindakan Tambahan.",
  // E1-01 paket (T-076)
  package_invoice: "Paket dijual sendiri: satu paket, jumlah 1, atas nama pasien, tanpa kunjungan.",
  voucher_with_paylater: "Voucher dan paylater tidak bisa di satu tagihan, karena uang kembalinya lewat dua penyedia. Pilih salah satu.",
  voucher_amount: "Jumlah vouchernya lebih besar dari harga item di penawaran itu. Isi sebesar harga penawarannya, sisa tagihan dibayar dengan cara lain.",
  bill_moved: "Tagihan ini baru saja dibayar di layar lain, jadi pembayaran ini belum dicatat. Cocokkan struk dan sisanya dulu sebelum menerima lagi.",
  package_unpaid_twin: "Paket ini sudah ditagih untuk pasien yang sama dan belum dibayar. Terima pembayarannya di tagihan itu, atau ajukan pembatalannya dulu.",
  package_empty: "Paket ini belum punya isi. Owner atau admin pusat dapat melengkapinya di Isi Paket.",
  package_not_sold_now: "Paket ini sudah tidak dijual. Pilih paket lain, atau minta Owner, Admin Pusat, atau Manajer menekan Jual Lagi di halaman paketnya.",
  bundle_discount: "Harga paket ini sudah harga jadi untuk layanan dan produknya, jadi tidak bisa ditambah diskon atau kode promo.",
  package_product_price: "Harga produk di paket ini belum lengkap di cabang ini.",
  bundle_product_gone: "Salah satu produk di paket ini sudah tidak dijual. Minta Owner atau Admin Pusat memperbarui Isi Paket.",
  package_service_price: "Harga layanan di paket ini belum lengkap di cabang ini.",
  min_dp: "Pembayaran pertama paket belum mencapai DP minimal yang tertulis di atas.",
  // E1-02 diskon manual (T-080) dan kode promo (T-081)
  discount_pending: "Diskon menunggu persetujuan. Baris itu belum bisa dibayar.",
  // P06: every discount by hand says why (0259)
  listed_price: "Harga lama itu tidak berlaku lagi untuk item ini. Muat ulang halaman, lalu pilih harga yang tersedia.",
  listed_price_alone: "Harga lama di daftar tidak bisa digabung dengan diskon atau kode promo.",
  discount_reason: "Pilih alasan diskon.",
  discount_note: "Tulis catatan singkat untuk alasan lain (3 sampai 200 huruf).",
  discount_original: "Pilih tindakan yang diulang. Diskonnya paling banyak sebesar yang dibayar pasien untuk tindakan itu.",
  discount_reason_full: "Alasan ini tidak bisa menggratiskan seluruh harga. Kurangi diskonnya, atau pilih Touch-up, Hadiah, Staf atau keluarga, atau Kerja sama konten.",
  "original line not found": "Tindakan yang diulang tidak ditemukan. Muat ulang halaman.",
  promo: "Kode promo tidak dikenal.",
  promo_and_discount: "Pilih satu untuk tiap baris: diskon atau kode promo.",
  promo_inactive: "Kode promo tidak aktif.",
  promo_outside_period: "Kode promo di luar masa berlakunya.",
  promo_exhausted: "Kuota kode promo sudah habis, atau vouchernya sudah dipakai.",
  voucher_patient: "Voucher ini milik pasien lain. Hanya pasiennya sendiri atau wali dan anak yang sudah tercatat yang bisa memakainya.",
  voucher_medicine: "Voucher tidak berlaku untuk obat.",
  promo_branch: "Kode promo tidak berlaku di cabang ini.",
  promo_item: "Kode promo tidak berlaku untuk item ini.",
  "promo item or branch": "Kode promo tidak berlaku untuk item atau cabang ini.",
  promo_member: "Potongan ini hanya untuk pasien yang masih menjadi member.",
  promo_patient_limit: "Pasien ini sudah memakai kode promo ini sebanyak batasnya.",
  promo_terms: "Tagihan ini belum memenuhi syarat kode promo.",
  // q-market-2 (0327)
  promo_min_spend: "Tagihan ini belum mencapai minimum kode promo. Obat tidak ikut dihitung.",
  promo_birthday: "Kode ini hanya untuk pasien yang berulang tahun bulan ini.",
  promo_birthday_unknown: "Kode ulang tahun butuh pasien dengan tanggal lahir. Pilih pasiennya, atau lengkapi tanggal lahir di Data Pasien.",
  // MF-2 (0501): days and hours, first time, together with another item, a number of treatments, promo price
  promo_hours: "Kode promo ini tidak berlaku pada hari atau jam sekarang.",
  promo_first: "Kode ini hanya untuk yang pertama kali. Pasien sudah pernah menerima item ini di klinik.",
  promo_first_unknown: "Kode untuk yang pertama kali butuh nama pasien. Pilih pasiennya dulu.",
  promo_first_one: "Kode untuk yang pertama kali hanya untuk satu unit. Ubah jumlahnya menjadi 1, atau tagih sisanya di baris lain tanpa kode.",
  promo_with_item: "Kode ini hanya berlaku bila item pasangannya ada di tagihan yang sama. Lihat syaratnya di kode itu.",
  promo_min_items: "Jumlah tindakan di tagihan ini belum cukup untuk kode promo itu.",
  promo_price_higher: "Harga promo kode itu tidak lebih rendah dari harga item ini, jadi tidak ada potongan.",
  promo_lost: "Syarat kode promo di tagihan ini tidak terpenuhi lagi karena ada item yang dibatalkan. Lepas kodenya dulu, lalu terima pembayaran.",
  promo_needs_line: "Item ini menjadi syarat kode promo yang sudah dibayar. Batalkan pembayarannya dulu, atau batalkan juga item yang memakai kode itu.",
  person_code: "Kode promo orang itu tidak dikenal. Periksa kodenya, atau kosongkan.",
  promo_payment: "Kode promo di tagihan ini hanya berlaku untuk cara bayar tertentu, dalam satu pembayaran. Pakai cara itu, atau lepas kodenya dulu.",
  promo_not_on_line: "Kode ini sudah tidak ada di tagihan. Muat ulang halaman.",
  promo_paid: "Kode tidak bisa dilepas karena tagihan sudah punya pembayaran atau QRIS/VA/Link yang menunggu.",
  "invoice line not found": "Item tagihan tidak ditemukan di cabang ini. Muat ulang halaman.",
  "promo codes are not available now": "Kode promo sedang tidak bisa dipakai. Lanjutkan tanpa kode.",
  // E1-10 DP booking (T-077)
  deposit_off: "Layanan ini tidak memakai DP di cabang ini.",
  deposit_not_asked: "Janji ini tidak perlu DP. Pasien cukup datang.", deposit_over_limit: "DP layanan ini di atas batas yang ditetapkan klinik. Minta Owner memeriksa Syarat DP.",
  deposit_exists: "Janji ini sudah punya DP.",
  clinic_cause: "Refund DP karena kendala klinik hanya oleh manajer cabang atau Owner.",
  deposit_decided: "DP ini sudah diputuskan (dipakai, dipindah, hangus, atau dikembalikan). Muat ulang halaman.",
  not_scheduled: "Janji ini tidak lagi terjadwal.",
  hold_expired: "Batas waktu menahan slot sudah lewat. Buat janji baru.",
  cash_tendered: "Uang diterima kurang dari jumlah DP.",
  deposit: "Periksa lagi cara bayar dan rincian DP.",
  refund: "Pilih cara mengembalikan DP dan tulis alasannya, 3 sampai 500 huruf.",
  "appointment not found": "Janji tidak ditemukan di cabang ini. Muat ulang halaman.",
  "deposit not found": "DP tidak ditemukan di cabang ini. Muat ulang halaman.",
  // E1-08 biaya konsultasi (T-079)
  consultation_fee_unset: "Biaya konsultasi belum diatur di Pengaturan.",
  consultation_item: "Layanan konsultasi tidak ada di Katalog, jadi biaya konsultasi belum bisa ditagih. Minta Owner menambahkannya di Katalog.",
  fee_already_charged: "Biaya konsultasi kunjungan ini sudah ditagih.",
  fee_decided: "Biaya konsultasi kunjungan ini sudah diputuskan.",
  not_a_consultation: "Kunjungan ini bukan kunjungan konsultasi.",
  purchase_on_visit: "Pasien membeli di kunjungan ini, jadi biaya konsultasi tidak ditagih.",
  no_control: "Tidak ada jadwal kontrol gratis yang berlaku untuk kunjungan ini.",
  control: "Pilih jadwal kontrol gratis yang berlaku.",
  complaint_used: "Keluhan ini sudah dipakai untuk membebaskan biaya konsultasi.",
  "complaint not found": "Keluhan tidak ditemukan. Muat ulang halaman, lalu pilih lagi.",
  "control not found": "Jadwal kontrol tidak ditemukan.",
  // E1-17 atribusi BC (T-087)
  not_a_bc: "Pilih staf BC.",
  attribution: "Pilih BC Closing atau BC Pembimbing.",
  fill_reason: "Tulis alasan BC baru diisi sekarang (3 sampai 500 huruf).",
  attribution_request: "Perubahan ini perlu persetujuan. Minta kasir, manajer, atau Keuangan mengajukannya.",
  attribution_pending: "BC tagihan ini sedang menunggu persetujuan. Tunggu keputusannya di Persetujuan, lalu ubah lagi bila perlu.",
  invoice_not_issued: "BC diisi setelah tagihan diterbitkan.",
  "invoice not found": "Tagihan tidak ditemukan di cabang ini. Muat ulang halaman.",
  // E1-04 Kirim Tagihan WhatsApp (T-094)
  nothing_unpaid: "Tidak ada tagihan kunjungan yang belum dibayar.",
  bill_template_missing: "Templat WhatsApp tagihan belum disetujui. Owner, Admin Pusat, atau Marketing dapat menyiapkannya di halaman Templat WhatsApp.",
  "the tenant cannot send a bill now": clinicClosed("Tagihan belum bisa dikirim"),
};
// Whole rupiah only ("12.500", "Rp 1.250.000"); "12.50" or "1,5" is refused, never read as 1250 (DEC-145 review K1).
const money = (s: string) => { const t = s.trim().replace(/^Rp\s*/i, ""); if (t === "") return ""; const v = parseWhole(t, true); return typeof v === "number" ? String(v) : "invalid"; };
const next = (p: KasirFormState, s: KasirFormState): KasirFormState => ({ ...s, n: (p.n ?? 0) + 1 });
// HYG-AUDIT-95: a refusal before the database call keeps n, so the form keeps its key (unused, or the one to keep after an
// unknown outcome); a malformed key still rotates with next (only a remount draws a valid one).
const stay = (p: KasirFormState, s: KasirFormState): KasirFormState => ({ ...s, n: p.n ?? 0 });
const message = (e: unknown) => {
  if (e instanceof GoLiveBlockedError) return "Data pasien sungguhan belum bisa disimpan: persyaratan dari KlinikMu belum lengkap. Hubungi KlinikMu.";
  if (e instanceof CommandError) {
    const r = (e as { reason?: string }).reason ?? "";
    return REASON[r] ?? REASON[r.replace(/^.*: /, "")] ?? COPY[e.code] ?? COPY.ERR_FORBIDDEN;
  }
  return unsure("kasir", e);
};
async function run<R>(p: KasirFormState, f: FormData, fn: (db: Db, key: string) => Promise<R>, done: (r: R) => KasirFormState, door?: Door): Promise<KasirFormState> {
  const key = str(f, "key");
  if (!UUID.test(key)) return next(p, { error: COPY.ERR_INVALID_INPUT });
  const rc = await requestContext();
  if (rc.kind === "redirect") redirect(rc.to);
  if (rc.kind === "blocked") return stay(p, { error: COPY.ERR_FORBIDDEN });
  if (staleContext(f, rc.active.context)) return stay(p, { error: STALE_CONTEXT });
  let r: R;
  let into: ColleagueDrawer | null = null;
  try {
    r = await withTenantContext(await appPool(), rc.active.context, async (db) => {
      if (door) await askDrawer(db, f, door);
      const x = await fn(db, key);
      into = door ? await paidInto(db, key, door) : null;
      return x;
    });
  } catch (e) {
    const asked = door && await drawerAnswer(e, rc.active.context, door);
    if (asked) return asked.answered ? next(p, asked.state) : stay(p, asked.state); // a question uses no key up
    // An unknown outcome (not a domain refusal) may have committed: keep n so the form keeps its key and a retry replays
    // instead of posting twice (HYG-AUDIT-2 review MINOR-4). Known answers rotate the key as before.
    if (!known(e)) return { ...p, error: message(e), ok: undefined, at: undefined, n: p.n ?? 0 };
    return next(p, { error: message(e) });
  }
  revalidatePath("/kasir", "layout");
  return next(p, { ...done(r), ...(await rememberDrawer(rc.active.context, into, door)) });
}
const branchOf = (f: FormData) => (UUID.test(str(f, "branch")) ? str(f, "branch") : null);

// Lines arrive as item:<n>, qty:<n> and, for a visit selection product billed at its exact quantity, sel:<n>; an approved addition
// carries plan:<n>, a waiting medicine rx:<n> (P03), (E1-05, its own all-addition tagihan); an optional manual discount disc:<n> (rupiah, E1-02, SET-12 limits and
// the PR-72 approval decided by the server) or promo code promo:<n> (E1-02, PR-77). 1–20 rows; a removed row is absent. The server
// checks every link (tenant, branch, visit, item, exact quantity, one live line) — T-105 G-Q4 S1, T-074, T-080, T-081.
const PROMO = /^[A-Z0-9-]{3,32}$/;
// why:<n>, note:<n>, orig:<n>, fee:<n>: why the row is discounted by hand (P06)
type Wrong = { error: string; fields: Record<string, string> }; // the refusal and the input it is about
const wrongAt = (field: string, error: string): Wrong => ({ error, fields: { [field]: error } });
function whyOf(f: FormData, i: number): DiscountWhy | Wrong {
  const reason = str(f, `why:${i}`), note = str(f, `note:${i}`), orig = str(f, `orig:${i}`), person = str(f, `person:${i}`).toUpperCase();
  if (!isReason(reason)) return wrongAt(`why:${i}`, REASON.discount_reason);
  if ((reason === "lain" || note) && (note.length < 3 || note.length > 200)) return wrongAt(`note:${i}`, reason === "lain" ? REASON.discount_note : "Catatan diskon 3 sampai 200 huruf, atau kosongkan.");
  if (reason === "touch_up" && !UUID.test(orig)) return wrongAt(`orig:${i}`, REASON.discount_original);
  return { reason, ...(note ? { note } : {}), ...(reason === "touch_up" ? { originalLineId: orig } : {}), ...(str(f, `fee:${i}`) === "1" ? { waiveFee: true } : {}), ...(reason === "konten" && person ? { personCode: person } : {}) };
}
function lines(f: FormData): KasirLine[] | Wrong | null {
  const out: KasirLine[] = [];
  if ([...f.keys()].some((k) => /^item:\d{3,}$/.test(k))) return { error: "Paling banyak 100 item dalam satu tagihan.", fields: {} }; // the database's limit; a row past it is never dropped in silence
  for (let i = 0; i < 100; i++) {
    const item = str(f, `item:${i}`);
    if (!item) continue;
    const q = str(f, `qty:${i}`);
    const sel = str(f, `sel:${i}`);
    const plan = str(f, `plan:${i}`);
    const rx = str(f, `rx:${i}`);
    const disc = money(str(f, `disc:${i}`));
    const promo = str(f, `promo:${i}`).toUpperCase();
    if (!UUID.test(item) || !/^\d{1,5}$/.test(q) || Number(q) < 1 || (sel && !UUID.test(sel)) || (plan && !UUID.test(plan)) || (rx && !UUID.test(rx))) return null;
    if (disc && !MONEY.test(disc)) return wrongAt(`disc:${i}`, "Isi diskon dalam rupiah.");
    if (promo && !PROMO.test(promo)) return wrongAt(`promo:${i}`, "Kode promo terdiri dari 3 sampai 32 huruf besar, angka, atau tanda hubung.");
    if (promo && Number(disc || 0) > 0) return wrongAt(`promo:${i}`, REASON.promo_and_discount);
    const why = Number(disc || 0) > 0 ? whyOf(f, i) : undefined;
    if (why && "error" in why) return why;
    const lp = str(f, `lp:${i}`), lnote = str(f, `lnote:${i}`); // P09: the old price of a printed list
    if (lp && !/^[1-9]\d{0,12}$/.test(lp)) return null;
    if (lp && (promo || Number(disc || 0) > 0)) return wrongAt(`lp:${i}`, REASON.listed_price_alone);
    if (lp && (lnote.length < 3 || lnote.length > 200)) return wrongAt(`lnote:${i}`, "Tulis di mana harga lama itu tertulis, 3 sampai 200 huruf.");
    out.push({ itemId: item, quantity: Number(q), ...(why ? { why } : {}), ...(sel ? { selectionItemId: sel } : {}), ...(plan ? { planItemId: plan } : {}), ...(rx ? { dispensingId: rx } : {}),
      ...(Number(disc || 0) > 0 ? { discount: Number(disc) } : {}), ...(promo ? { promoCode: promo } : {}), ...(lp ? { listed: { price: Number(lp), note: lnote } } : {}) });
  }
  return out.length ? out : null;
}

// ── Buat Tagihan (visit or addition), Jual Cepat (counter) and Jual Paket (E1-01: patient, no visit, not counter): open a draft
// and issue it in one step (keys derived from the form's one key). A package sale may name its closing BC (E1-17) in the same step.
export async function issueAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const ls = lines(f);
  if (ls && "error" in ls) return stay(p, ls);
  if (!ls) return stay(p, { error: "Pilih item dan isi jumlahnya, paling sedikit 1." });
  const visit = str(f, "visit");
  const patient = str(f, "patient");
  const pkg = str(f, "sale") === "package";
  const closing = str(f, "closing_bc");
  const counter = !visit && !pkg;
  // GF-1: goods that are not there are asked about once; "later" is the answer "dibayar sekarang, diambil nanti"
  const missing = pkg ? [] : await shortNow(f, ls);
  const about = missing.map((x) => `${x.itemId}:${x.asked}`).join();
  if (missing.length > 0 && str(f, "later") !== "1" && str(f, "later") !== about) return stay(p, { short: missing });
  if (visit && (!UUID.test(visit) || !UUID.test(patient))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (patient && !UUID.test(patient)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (pkg && (visit || !patient || ls.length !== 1 || ls[0].quantity !== 1)) return stay(p, { error: REASON.package_invoice });
  if (closing && (!pkg || !UUID.test(closing))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const request = str(f, "request"), seen = str(f, "seen");
  if (request && (!counter || !UUID.test(request)) || seen && !UUID.test(seen)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const s = await run(p, f, async (db, key) => {
    const { invoiceId } = await openKasirInvoice(db, key, { branchId: branchOf(f), patientId: patient || null, visitId: visit || null, counter, closingBcId: closing || null, requestId: request || null });
    const r = await issueKasirInvoice(db, `${key}:i`, invoiceId, ls);
    if (request) await linkRequestBill(db, `${key}:r`, request, r.invoice_id, seen || null); // refused: the bill goes back with it
    if (closing) await attributeSale(db, `${key}:a`, r.invoice_id, { closingBcId: closing });
    // the patient is told when it comes in
    if (missing.length > 0 && patient && missing[0].note) await addWaits(db, `${key}:w`, patient, missing.map((x) => ({ itemId: x.itemId, quantity: x.asked })));
    return r;
  }, (r) => redirect(`/kasir/${r.invoice_id}`)); // one path (N01): the bill opens, ready to pay; its waiting discounts are named there
  if (request && s.error === REASON.request_billed) {
    const bill = await billInForce(request);
    if (bill) return { ...s, error: undefined, billed: { bill, later: missing.length > 0 ? about : "" } };
  }
  // Two people sold the same package at once (0360): the refusal leads to the bill that waits for its payment.
  return pkg && s.error === REASON.package_unpaid_twin ? { ...s, bill: await unpaidBill(patient, ls[0].itemId) } : s;
}
export type ShortLine = Short & { name: string; /** this role notes who waits */ note: boolean };
async function shortNow(f: FormData, ls: KasirLine[]): Promise<ShortLine[]> {
  const rc = await requestContext();
  if (rc.kind !== "ok" || staleContext(f, rc.active.context)) return []; // the command says why
  const c = rc.active.context;
  return withTenantContext(await appPool(), c, async (db) => {
    const short = shortOf(ls, await freeStock(db, branchOf(f), ls.map((l) => l.itemId)));
    if (short.length === 0) return [];
    return short.map((x) => ({ ...x, name: x.name ?? "Produk", note: c.actingRole === "fo_cashier" || c.actingRole === "manager" }));
  }).catch((e) => { if (e instanceof CommandError) return []; throw e; });
}
// ── Kabari Saat Ada (GF-1): the patient waits for goods; she is told when they come in ──
export async function waitAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const patient = str(f, "patient");
  const items = f.getAll("wait").map((x) => /^([0-9a-f-]{36}):(\d{1,4})$/i.exec(String(x))).filter((m) => m !== null).map((m) => ({ itemId: m[1], quantity: Number(m[2]) }));
  if (!UUID.test(patient)) return stay(p, { error: "Pilih pasiennya dulu." });
  if (items.length === 0 || !items.every((x) => UUID.test(x.itemId) && x.quantity > 0)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => addWaits(db, `${key}:k${p.n ?? 0}`, patient, items), (r) => ({ ok: r.added === 0 ? "Pasien ini sudah tercatat menunggu barang itu." : "Dicatat. Front office mendapat tugas begitu barangnya datang." }));
}
export async function closeWaitAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const id = str(f, "wait"), outcome = str(f, "outcome");
  if (!UUID.test(id) || (outcome !== "told" && outcome !== "dropped")) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => closeWait(db, key, id, outcome), () => ({ ok: outcome === "told" ? "Pasien sudah dikabari." : "Dihapus dari daftar tunggu." }));
}
async function billInForce(request: string): Promise<RequestBill | undefined> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return undefined;
  return withTenantContext(await appPool(), rc.active.context, async (db) => (await requestBills(db, [request])).find((b) => b.live)).catch(() => undefined); // the refusal stands without its bill
}
async function unpaidBill(patient: string, item: string): Promise<string | undefined> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return undefined;
  return withTenantContext(await appPool(), rc.active.context, async (db) => {
    const open = (await patientPackages(db, patient)).packages.filter((x) => x.state === "active" && x.paid === 0).map((x) => x.id);
    return (await db.query(`select invoice_id from packages where id = any($1) and item_id = $2 and invoice_id is not null limit 1`, [open, item])).rows[0]?.invoice_id as string | undefined;
  }).catch(() => undefined); // the refusal stands without its link
}

// ── Tidak Diambil / Jadi Diambil (P03): one waiting product or medicine of the visit; the pharmacist takes it off the queue ───────
export async function declineProductAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const id = str(f, "dispensing");
  const undo = str(f, "undo") === "1";
  if (!UUID.test(id)) return stay(p, { error: REASON["product not found"] });
  return run(p, f, (db, key) => (undo ? withdrawDecline(db, key, id) : declineProduct(db, key, id)),
    () => ({ ok: undo ? "Tanda dicabut. Item ini bisa ditagih lagi." : "Ditandai tidak diambil. Apoteker membatalkannya di apotek." }));
}

// ── Terima: tenders arrive as m:<n>, a:<n>, t:<n> (cash tendered), d:<n>:<field> ─────────────────────────────────────
export async function receiveAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  if (!UUID.test(invoice)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  const refuse = (error: string, field: string | null) => stay(p, { error, ...(field ? { fields: { [field]: error } } : {}) });
  const tenders: Tender[] = [], machines: string[] = [];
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
      const months = instalmentOf(m, d.card_type ?? "", str(f, `d:${i}:instalment_months`));
      if (months) d.instalment_months = months;
      if (Object.keys(d).length) t.details = d;
    }
    if (m === "paylater") {
      const provider = str(f, `d:${i}:provider`);
      const ref = str(f, `d:${i}:reference`).replace(/\s+/g, "");
      if (!(PAYLATER_PROVIDERS as readonly string[]).includes(provider)) return refuse(REASON.paylater_provider, `d:${i}:provider`);
      if (!PAYLATER_REF.test(ref)) return refuse(REASON.paylater_reference, `d:${i}:reference`);
      t.details = { provider, reference: ref };
    }
    if (m === "voucher") {
      const provider = str(f, `d:${i}:provider`);
      const ref = str(f, `d:${i}:reference`).replace(/\s+/g, "");
      if (provider.length < 2) return refuse(REASON.voucher_platform, `d:${i}:provider`);
      if (!VOUCHER_CODE.test(ref)) return refuse(REASON.voucher_code, `d:${i}:reference`);
      t.details = { provider, reference: ref };
    }
    // HYG-AUDIT-35: manual QRIS needs the reference shown in the merchant app (spaces removed; the database checks the format and
    // that the tenant never used it before).
    if (m === "qris_manual") {
      const ref = str(f, `d:${i}:reference`).replace(/\s+/g, "");
      if (!QRIS_REF.test(ref)) return refuse(REASON.qris_reference, `d:${i}:reference`);
      t.details = { reference: ref };
    }
    tenders.push(t); machines.push(machineOf(f, m, `d:${i}:`));
  }
  if (!tenders.length) return stay(p, { error: "Pilih metode bayar." });
  if (tenders.filter((t) => t.method === "cash").length > 1) return stay(p, { error: "Isi tunai cukup di satu baris." });
  const seen = str(f, "left");
  const s = await run(p, f, (db, key) => withTakenFloat(db, async () => {
    const r = await receivePayment(db, key, invoice, tenders, MONEY.test(seen) ? Number(seen) : undefined);
    await chooseMachines(db, r.receipt_id, seqOf(tenders).map((n, i) => ({ seq: n, machine: machines[i] }))); // MF-7: in the same transaction
    return r;
  }, { kind: "invoice", id: invoice }), ({ r, taken, opened }) => ({ ok: `Pembayaran diterima. Struk ${r.number}.`, receipt: r.receipt_id, change: r.change, taken, opened }),
  { command: "payment_receive", cash: tenders.some((t) => t.method === "cash"), kind: "invoice", id: invoice });
  if (s.error === REASON.overpayment || s.error === REASON.discount_pending) return { ...s, at: str(f, "at") };
  if (s.error === REASON.bill_moved) revalidatePath(`/kasir/${invoice}`); // the page shows what the other payment left
  return s;
}

// "Ganti Laci": this browser forgets the colleague's drawer, so the next cash is asked about again. It moves no money and is no write of the clinic.
export async function changeDrawerAction(): Promise<void> {
  await forgetDrawer();
  revalidatePath("/kasir/tutup");
}

// ── Lepas Kode (q-market-2) ──
export async function takeOffPromoAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const line = str(f, "line");
  if (!UUID.test(line)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => takeOffPromo(db, key, line), (r) => ({ ok: `Kode dilepas. Sisa tagihan ${rp(r.outstanding)}.` }));
}

// ── Ajukan Void ──────────────────────────────────────────────────────────────────────────────────────────────────────
export async function voidAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  const reason = str(f, "reason");
  if (!UUID.test(invoice)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (reason.length < 3) return stay(p, { error: REASON.reason });
  return run(p, f, (db, key) => requestVoid(db, key, invoice, reason), () => ({ ok: "Pembatalan diajukan dan menunggu keputusan di Persetujuan." }));
}

// ── Pembayaran Online (T-073): create a QRIS/VA/Link charge, Cek Status, Batalkan ───────────────────────────────────
const SETTLED: Record<string, string> = {
  applied: "Pembayaran online diterima.",
  flagged: "Pembayaran online diterima, tetapi perlu ditinjau. Lihat catatannya di tagihan ini.",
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
    return done({ hits: hits.slice(0, 20), more: hits.length > 20, q });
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
  return run(p, f, (db, key) => chargeConsultationFee(db, key, visit), (r) => redirect(`/kasir/${r.invoice_id}`)); // N01: the row leaves the list with the answer, so the bill opens
}
export async function exemptConsultationAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const visit = str(f, "visit");
  const waiver = str(f, "waiver");
  const ref = str(f, "ref");
  if (!UUID.test(visit) || (waiver !== "control" && waiver !== "complaint")) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!UUID.test(ref)) return stay(p, { error: waiver === "control" ? REASON.control : "Pilih keluhan yang memberi kontrol gratis." });
  const x: Exemption = waiver === "control" ? { waiver, controlId: ref } : { waiver, complaintTaskId: ref };
  return run(p, f, (db, key) => exemptConsultationFee(db, key, visit, x), () => ({ ok: "Biaya konsultasi dibebaskan." }));
}

// E1-10 DP booking (PR-22, BILL-13): Terima DP for a scheduled appointment (the amount is the service's DP, decided by the server;
// a KW receipt), and Refund DP for a clinic cause (cancels the appointment when still scheduled). Applying a held DP happens at
// the visit tagihan's issue (deposits.ts), shown on that tagihan.
const DEP_METHODS = ["cash", "edc", "transfer"] as const; // back to the patient; a DP is also received from the balance (0249)
const DEP_IN = [...DEP_METHODS, "balance", "qris_manual"] as const;
export async function receiveDepositAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const appt = str(f, "appointment");
  const method = str(f, "method") as (typeof DEP_IN)[number];
  if (!UUID.test(appt) || !DEP_IN.includes(method)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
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
    if (v && (method === "edc" || method === "transfer")) details[k] = v.slice(0, 60);
  }
  Object.assign(details, cardDetails(method, str(f, "card_type"), str(f, "instalment_months")));
  if (method === "qris_manual") {
    details.reference = str(f, "reference").replace(/\s+/g, "");
    if (!QRIS_REF.test(details.reference)) return stay(p, { error: REASON.qris_reference });
  }
  return run(p, f, async (db, key) => {
    const r = await receiveDeposit(db, key, appt, { method, ...(cashTendered !== undefined ? { cashTendered } : {}), ...(Object.keys(details).length ? { details } : {}) });
    await chooseMachines(db, r.receipt_id, [{ seq: 1, machine: machineOf(f, method) }]);
    return r;
  },
    (r) => ({ ok: r.change > 0 ? `DP diterima. Struk ${r.number}. Kembalian ${rp(r.change)}.` : `DP diterima. Struk ${r.number}.`, receipt: r.receipt_id, change: r.change }),
    { command: "deposit_receive", cash: method === "cash", kind: "appointment", id: appt });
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

// E1-17 Atribusi BC (PR-23, BILL-15/16, DEC-099 (2)): set the closing/guiding BC of a non-counter tagihan. A forgotten BC is
// filled in at once only by somebody else on the day of the sale, before a submitted batch, with a reason once money was received (0255); every other
// case and replacing a set BC waits in Persetujuan (attribution_correction).
export async function attributeAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const invoice = str(f, "invoice");
  const closing = str(f, "closing_bc");
  const guiding = str(f, "guiding_bc");
  const reason = str(f, "reason");
  if (!UUID.test(invoice) || (closing && !UUID.test(closing)) || (guiding && !UUID.test(guiding))) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  if (!closing && !guiding) return stay(p, { error: REASON.attribution });
  if (reason && (reason.length < 3 || reason.length > 500)) return stay(p, { error: "Tulis alasan koreksi (3 sampai 500 huruf)." });
  const out = await run(p, f, (db, key) => attributeSale(db, key, invoice, { closingBcId: closing || null, guidingBcId: guiding || null, reason: reason || null }),
    (r) => ({ ok: r.state === "pending_approval" ? "Diajukan. BC tercatat setelah disetujui di Persetujuan." : "BC disimpan." }));
  // replacing a set BC without a reason: the server's 'reason' refusal, said for this form (not the void copy)
  return out.error === REASON.reason ? { ...out, error: "Tulis alasannya (3 sampai 500 huruf). Perubahan ini menunggu persetujuan." } : out;
}

// E1-04 Kirim Tagihan WhatsApp (PR-15, UX-12/UX-14): queues the visit's unpaid bill as the approved utility template (ids only;
// consent, budget and the suspended-tenant hold are applied at dispatch, which sends through the mock port — DEC-082).
export async function billAction(p: KasirFormState, f: FormData): Promise<KasirFormState> {
  const visit = str(f, "visit");
  if (!UUID.test(visit)) return stay(p, { error: COPY.ERR_INVALID_INPUT });
  return run(p, f, (db, key) => sendWhatsappBill(db, key, visit), () => ({
    ok: whatsappSending() ? "Tagihan masuk antrean WhatsApp. Terkirim bila pasien setuju menerima pesan."
      : "Tagihan masuk antrean WhatsApp. Kirim pesan WhatsApp belum aktif, jadi pasien belum menerimanya.",
  }));
}
