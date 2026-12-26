// Cabang labels (T-036). Kept outside the "use client" forms module: a server page importing a value
// from a client module gets a client reference, not the data ("undefined" in the subtitle, browser run 1).
export const ABOUT = "Alamat, jam buka, ruang, layanan dan izin setiap cabang."; // the line under Data Cabang
export const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
export const TZ_LABEL: Record<string, string> = { "Asia/Jakarta": "WIB (Jakarta)", "Asia/Makassar": "WITA (Makassar)", "Asia/Jayapura": "WIT (Jayapura)" };
export const ROOM_LABEL: Record<string, string> = { consultation: "Ruang konsultasi", treatment: "Ruang tindakan", pharmacy: "Ruang farmasi" };
export const DEVICE_LABEL: Record<string, string> = {
  laser: "Laser", laser_ablative: "Laser ablatif", laser_non_ablative: "Laser non-ablatif", ipl: "IPL", rf: "Radiofrekuensi (RF)", hifu: "HIFU",
  microneedling_device: "Alat microneedling", centrifuge: "Sentrifus", facial_machine: "Mesin facial",
};

// The tabs of a branch (?bagian=) and the sections on each. The other pages link to a section by its hash (#jam, #izin): open-section.tsx
// turns that into its tab. Riwayat stands only for a role that reads the audit log.
export const TABS = [
  { id: "profil", label: "Profil", sections: ["identitas", "whatsapp", "lokasi", "situs"] },
  { id: "jam", label: "Jam Buka", sections: ["jam", "libur"] },
  { id: "ruang", label: "Ruang & Alat", sections: ["ruang", "alat"] },
  { id: "layanan", label: "Layanan", sections: ["layanan"] },
  { id: "izin", label: "Izin", sections: ["izin"] },
  { id: "riwayat", label: "Riwayat", sections: ["riwayat"] },
] as const;
/** A section as it was drawn, sent back with the form (`seen`): a save over somebody else's change is refused (actions.ts, unchanged). */
export const drawnProfile = (b: Record<string, unknown>, section: string) => {
  const of: Record<string, string[]> = {
    identitas: ["name", "timezone", "address"], kontak: ["whatsappNumber"], lokasi: ["mapUrl"], situs: ["publishFrom", "publishUntil"],
    izin: ["licenceNumber", "nib", "facilityCode", "satusehatOrgId", "responsibleStaffId"],
  };
  return JSON.stringify((of[section] ?? []).map((k) => b[k] ?? null));
};
// Salin dari cabang (PF-7), in the order of the page.
export const COPY_PARTS: { id: "hours" | "rooms" | "services" | "prices" | "stock"; label: string; count: (n: number) => string }[] = [
  { id: "hours", label: "Jam buka", count: (n) => `${n} jadwal buka` },
  { id: "rooms", label: "Ruang", count: (n) => `${n} ruang` },
  { id: "services", label: "Layanan", count: (n) => `${n} layanan` },
  { id: "prices", label: "Harga khusus cabang", count: (n) => `${n} harga` },
  { id: "stock", label: "Batas minimum stok", count: (n) => `${n} barang` },
];
export type TabId = (typeof TABS)[number]["id"];

// Permenkes 11/2025: a clinic's outpatient service is open at least 8 hours a day. A plain warning on Jam Buka; nothing is refused.
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const MIN_OPEN_HOURS = 8;
export function shortDays(weekly: readonly { weekday: number; opens: string; closes: string }[]): number[] {
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => {
    const open = weekly.filter((h) => h.weekday === d);
    return open.length > 0 && open.reduce((s, h) => s + mins(h.closes) - mins(h.opens), 0) < MIN_OPEN_HOURS * 60;
  });
}
