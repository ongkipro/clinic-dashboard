// Where the tax category of a new service starts (LEDGER-21, P01), for Tambah Layanan and the spreadsheet import. A new service is never
// exempt by itself: a clinic without PKP starts it as taxable with a basis that says nobody reviewed it (no VAT is charged until the
// clinic registers), a clinic registered for VAT, also from a later date, has to choose. No server imports: forms use the words.
import type pg from "pg";

export const NOT_REVIEWED = "Belum ditinjau bagian pajak klinik";
export const startTax = (pkp: boolean) => (pkp ? { tax_category: "", tax_basis: "" } : { tax_category: "taxable_service" as const, tax_basis: NOT_REVIEWED });
export const TAX_HELP = {
  pkp: "Klinik ini PKP. Pilih jasa kena pajak bila belum ada dasar tertulis untuk membebaskannya.",
  other: "Klinik belum terdaftar sebagai pemungut PPN (PKP), jadi PPN belum dipungut. Kategori ini ditinjau lagi saat klinik menjadi PKP.",
} as const;


// T2 (decided 2026-12-24, DECIDED-q-tax.md): which category the app proposes. Goods are taxable; a treatment without a health worker is taxable; a treatment
// by a doctor or a nurse is disputed, and the proposal is the safe side. In doubt taxable. The person who writes the item chooses; nothing changes by itself.
export const TAX_BASIS = {
  taxable: "Perawatan kecantikan, diperlakukan kena PPN",
  exempt: "Pelayanan medis oleh tenaga kesehatan, PP 49/2022 Pasal 11",
  goods: "Barang untuk dibawa pulang pasien, kena PPN",
} as const;
const NO_HEALTH_WORKER = ["facial", "body_treatment"];
export type TaxSuggestion = { category: "taxable_service" | "taxable_goods" | null; basis: string; text: string; views?: [string, string] };
export function taxSuggestion(kind: string, category = ""): TaxSuggestion {
  if (kind === "product" || kind === "material") return { category: "taxable_goods", basis: TAX_BASIS.goods, text: "Produk dan krim yang dibawa pulang pasien kena PPN, juga yang diberikan dokter klinik." };
  if (kind === "package") return { category: null, basis: "", text: "Ikuti isinya, bukan nama paketnya. Bila isinya ada yang bebas dan ada yang kena PPN, buat dua paket atau pilih kena pajak." };
  if (!category || NO_HEALTH_WORKER.includes(category)) return { category: "taxable_service", basis: TAX_BASIS.taxable, text: "Perawatan kecantikan tanpa tenaga kesehatan kena PPN. Bila ragu, pilih kena pajak." };
  return { category: "taxable_service", basis: TAX_BASIS.taxable, text: "Untuk tindakan dokter atau perawat belum ada kepastian. Usulan yang aman: kena pajak.", views: [
    "Kena PPN: petugas pajak pernah menjawab bahwa klinik kecantikan memungut PPN, dan kekurangan pungutan dibayar klinik beserta sanksinya.",
    "Bebas PPN: PP 49/2022 Pasal 11 membebaskan jasa dokter, perawat, dan klinik kesehatan tanpa menyebut klinik kecantikan. Lebih kuat bila ada keluhan, diagnosis, dan catatan rekam medis.",
  ] };
}
// Who answers for an exempt item stands behind its basis, so it is kept with every version and shows wherever the basis does.
const BY = ". Penanggung jawab: ";
export const splitBasis = (basis: string) => { const at = basis.lastIndexOf(BY); return at < 0 ? { text: basis, by: "" } : { text: basis.slice(0, at), by: basis.slice(at + BY.length) }; };
export const joinBasis = (text: string, by: string) => { // a name alone is no basis
  const basis = text.trim().replace(/[.\s]+$/, "");
  return basis && by.trim() ? `${basis}${BY}${by.trim()}` : basis && text.trim();
};

/** Every member reads its own clinic row; the profile page (tax_profile_get) is for fewer roles. */
export async function clinicIsPkp(db: pg.ClientBase): Promise<boolean> {
  return (await db.query<{ is_pkp: boolean }>(`select is_pkp from tenants`)).rows[0]?.is_pkp === true;
}
