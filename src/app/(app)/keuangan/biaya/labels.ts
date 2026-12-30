// Labels of Biaya Operasional & Kas Kecil (UX-22 ▸ Biaya; T-084).
// "Tunai" is readable and filterable for old expenses; since 0273 (rulebook 86) a new one is paid from petty cash, the bank, or not yet.
export const FUNDING: Record<string, string> = { petty_cash: "Kas Kecil", cash: "Tunai", bank: "Bank", unpaid: "Belum Dibayar" };
/** Source labels in lists and detail: once paid, a supplier debt still came through a payable, never "Belum Dibayar". */
export const SOURCE: Record<string, string> = { ...FUNDING, unpaid: "Lewat utang pemasok" };
/** What a category stands for in Laba per Cabang (PF-4). */
export const MEANING = { "": "Biaya lain", salary: "Gaji", rent: "Sewa", clinic: "Biaya seluruh klinik" } as const;
export const PAYABLE: Record<string, [string, "warning" | "success" | "neutral"]> = {
  open: ["Utang terbuka", "warning"], paid: ["Utang lunas", "success"], reversed: ["Utang dibatalkan", "neutral"],
};
export const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n).replace(/\s/g, "");
export const day = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
export const ROLE: Record<string, string> = { owner: "Owner", finance: "Keuangan", manager: "Manajer Cabang" };
