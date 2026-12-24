// Where the tax category of a new service starts (LEDGER-21, P01), for Tambah Layanan and the spreadsheet import. A new service is never
// exempt by itself: a clinic without PKP starts it as taxable with a basis that says nobody reviewed it (no VAT is charged until the
// clinic registers), a clinic registered for VAT, also from a later date, has to choose. No server imports: forms use the words.
import type pg from "pg";

export const NOT_REVIEWED = "Belum ditinjau penasihat pajak";
export const startTax = (pkp: boolean) => (pkp ? { tax_category: "", tax_basis: "" } : { tax_category: "taxable_service" as const, tax_basis: NOT_REVIEWED });
export const TAX_HELP = {
  pkp: "Klinik ini PKP. Pilih jasa kena pajak bila belum ada saran tertulis dari penasihat pajak.",
  other: "Klinik belum PKP, jadi PPN belum dipungut. Kategori ini ditinjau lagi saat klinik menjadi PKP.",
} as const;

/** Every member reads its own clinic row; the profile page (tax_profile_get) is for fewer roles. */
export async function clinicIsPkp(db: pg.ClientBase): Promise<boolean> {
  return (await db.query<{ is_pkp: boolean }>(`select is_pkp from tenants`)).rows[0]?.is_pkp === true;
}
