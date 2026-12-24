// Siapkan & Serahkan copy (UX-10; T-065): state, blocker, check and label words in Bahasa Indonesia.
import type { BatchPick, Blocker, Check, DispensingState, PrepList, ProductClass, ProductGroup, Receiver } from "../../../modules/pharmacy/pharmacy";
import { amount } from "../ruang/sisa/labels";

export const READERS = new Set(["pharmacist"]);
/** The patients Siapkan has a card for: medicines, products and treatment materials of one patient are one card; a treatment without a recipe has none. */
export const prepPatients = (l: PrepList) => new Set([...l.products, ...l.unsigned, ...l.treatments.filter((t) => t.request || t.blocker !== "no_recipe")]
  .map((x) => x.patient.patient_id ?? x.patient.visit_id)).size;
export const BLOCKER_LABEL: Record<Blocker, string> = {
  prescription_unsigned: "Resep belum ditandatangani",
  prescription_expired: "Resep sudah melewati masa berlaku",
  payment_unpaid: "Belum dibayar",
  not_billed: "Belum ditagih kasir",
  partly_billed: "Baru sebagian yang ditagih",
  not_taken: "Kasir mencatat: tidak diambil pasien",
  refund_pending: "Refund produk ini menunggu keputusan",
  refunded: "Uang produk ini sudah dikembalikan ke pasien",
  special_item: "Obat khusus (narkotika/psikotropika) tidak dapat diserahkan",
  stock_unavailable: "Batch kedaluwarsa, ditahan, atau stok tidak cukup",
  no_recipe: "Tindakan ini tidak punya daftar bahan",
  recipe_unmapped: "Bahan tindakan ini belum dihubungkan ke stok",
  room_depot_missing: "Cabang ini belum punya depot ruang tindakan",
  // P17 (0253)
  needs_prescription: "Produk ini perlu resep dokter",
  product_incomplete: "Golongan atau nomor izin edar produk belum lengkap atau sudah berakhir",
  batch_too_short: "Tidak ada batch yang tahan sampai obatnya habis dipakai",
  not_compounded: "Racikan belum dibuat",
};
// Red is for what is wrong with the medicine or the money that went back; what the desk or the doctor still does in the ordinary course is a
// wait (DECIDED-q-ux UX-8). A new blocker is red until it is named here.
const WAITS: ReadonlySet<Blocker> = new Set<Blocker>(["prescription_unsigned", "payment_unpaid", "not_billed", "partly_billed", "not_compounded"]);
export const blockerTone = (b: Blocker): "warning" | "blocked" => (WAITS.has(b) ? "warning" : "blocked");
export const STATE_LABEL: Record<DispensingState, string> = { queued: "Menunggu disiapkan", prepared: "Siap diserahkan", handed: "Diserahkan", cancelled: "Dibatalkan" };
export const CHECK_LABEL: Record<Check, string> = {
  identity: "Identitas pasien dan penulis resep",
  validity: "Resep asli, lengkap, dan masih berlaku",
  dose: "Dosis, cara pakai, dan berapa kali sehari",
  allergy: "Alergi dan interaksi dengan obat lain",
  clarification: "Hal yang ditanyakan ke dokter sudah jelas",
  label: "Etiket benar dan sudah ditempel",
  counselling: "Cara pakai sudah dijelaskan ke pasien",
};
/** A cosmetic sold without a prescription: the words of its four checks. */
export const PLAIN_CHECK: Partial<Record<Check, string>> = { identity: "Nama atau nomor tagihan", allergy: "Alergi dan kondisi kulit", label: "Barang, jumlah, dan tanggal kedaluwarsa", counselling: "Cara pakai" };
export const GROUP_LABEL: Record<ProductGroup, string> = { prescription: "Obat dengan resep", otc: "Obat tanpa resep", cosmetic: "Kosmetik", device: "Alat atau bahan habis pakai", compounded: "Racikan" };
/** P1: what the registration number stands for. The first letter decides, whatever group was chosen. */
export const CLASS_LABEL: Record<ProductClass, string> = {
  keras: "Obat keras", bebas_terbatas: "Obat bebas terbatas", bebas: "Obat bebas", bahan_alam: "Obat bahan alam", suplemen: "Suplemen kesehatan", kosmetik: "Kosmetik", alkes: "Alat kesehatan",
};
export const RELATION_LABEL: Record<Receiver["relation"], string> = { pasangan: "Pasangan", orang_tua: "Orang tua", anak: "Anak", keluarga: "Keluarga lain", pendamping: "Pendamping" };
/** P8: the four choices of the form; an ointment without water is a tick on the first one. */
export const FORM_LABEL: Record<string, string> = {
  setengah_padat: "Krim, salep, atau gel", salep_tanpa_air: "Salep tanpa air", kering: "Puyer, kapsul, atau tablet", cair: "Cair, tanpa pengawet", cair_pengawet: "Cair, dengan pengawet",
};
export const STORE_LABEL = { ruang: "Suhu ruang, di bawah 30°C", sejuk: "Tempat sejuk, 8 sampai 15°C", dingin: "Kulkas, 2 sampai 8°C" } as const;
const day = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" });
export const date = (iso: string) => day.format(new Date(iso));
// "SRM-2026-01 · 1 botol · kedaluwarsa 23 Des 2027"
export const batchText = (batches: readonly BatchPick[], unit: string) =>
  batches.map((b) => `${b.batch_no} · ${amount(Number(b.quantity), unit)} · kedaluwarsa ${date(b.expiry)}`).join("; ");
export const DEPOT_KIND: Record<string, string> = { apotek: "Apotek", gudang: "Gudang", ruang: "Ruang" };
// "Gudang (Gudang)" read as a stutter (audit V-R1): the kind only when the name does not already say it.
export const depotLabel = (d: { name: string; kind: string }) => {
  const k = DEPOT_KIND[d.kind] ?? d.kind;
  return d.name.toLocaleLowerCase("id").includes(k.toLocaleLowerCase("id")) ? d.name : `${d.name} (${k})`;
};
// The number on a copy of a prescription: the end of its id. The front of a v7 id is the time, so two prescriptions of the same minute would share it.
export const rxNumber = (id: string) => id.slice(-8).toUpperCase();
