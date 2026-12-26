// Onboarding checklist labels (T-027, UX-41): item keys and the database's blocker strings as
// Indonesian text. No server imports: used by server pages and by the console's client code.
// In the order the owner works through them (ringkasan/owner/go-live.ts), so that both sides of a call read the same list.
export const CHECKLIST_ITEMS = ["branch_setup", "staff_credentials", "catalog", "entity_tax", "money_settings", "payment_port", "waba", "satusehat", "data_move", "training"] as const;
export type ChecklistItemKey = (typeof CHECKLIST_ITEMS)[number];
/** Place of an item key or a `checklist:<item>` blocker in that order; every other blocker (the clinic's papers, the vendor's own) comes after. */
export const checklistPlace = (code: string) => {
  const at = CHECKLIST_ITEMS.indexOf(code.replace(/^checklist:/, "").split("@")[0] as ChecklistItemKey);
  return at < 0 ? CHECKLIST_ITEMS.length : at;
};

/** Asked before Mulai Beroperasi, never a blocker of it and in no count of it (0610). */
export const REMINDERS: readonly string[] = ["data_move", "training"];
export const counts = (item: string) => !REMINDERS.includes(item);
// The note of these two points is made from their own fields and read back into them.
export type Move = { file: string; rows: string; by: string };
const flat = (x: string) => x.replaceAll("·", " ").replace(/\s+/g, " ").trim();
export const moveNote = (m: Move) => `Berkas ${flat(m.file)} · ${Number(m.rows).toLocaleString("id-ID")} baris · diperiksa ${flat(m.by)}`;
export function readMove(note: string | null): Move {
  const m = /^Berkas (.+) · ([\d.]+) baris · diperiksa (.+)$/.exec(note ?? "");
  return m ? { file: m[1], rows: m[2].replaceAll(".", ""), by: m[3] } : { file: "", rows: "", by: "" };
}
const TRAINED = "Sudah dilatih: ";
export const trainedNote = (labels: readonly string[]) => (labels.length > 0 ? TRAINED + labels.join(", ") : "");
export const readTrained = (note: string | null): string[] => (note?.startsWith(TRAINED) ? note.slice(TRAINED.length).split(", ") : []);

// The blocker string the database names (`agreement:processor_agreement_signed`, `checklist:<item>[@<branch code>]`,
// `vendor:<reason>`, `clinical:<obligation>`) as Indonesian text for the console.
export const ITEM_LABEL: Record<ChecklistItemKey, string> = {
  entity_tax: "Badan usaha & status pajak",
  catalog: "Katalog layanan",
  staff_credentials: "Staf & kredensial",
  money_settings: "Pengaturan uang & kasir",
  payment_port: "Gerbang pembayaran",
  waba: "WhatsApp Business (WABA)",
  satusehat: "SATUSEHAT",
  branch_setup: "Data cabang",
  data_move: "Pindah data lama",
  training: "Pelatihan tim klinik",
};
const VENDOR_LABEL: Record<string, string> = {
  vendor_staff_maker_checker: "Tim KlinikMu belum punya Pemilik Platform dan Keuangan yang aktif dengan autentikator",
  profile_missing: "Profil perusahaan KlinikMu belum diisi",
  residency_opinion_required: "Opini residensi data belum ada",
  residency_opinion_negative: "Opini residensi data negatif",
  residency_opinion_inconclusive: "Opini residensi data tidak tegas",
};
// The clinical_go_live obligations (0030 labels; PR-97, Q-07), approved by the clinic in Kepatuhan.
const CLINICAL_LABEL: Record<string, string> = {
  clinical_authority_matrix: "Matriks kewenangan klinis",
  appointment_responsible_person: "Penunjukan Penanggung Jawab klinik",
  appointment_pharmacist: "Penunjukan apoteker penanggung jawab",
  sop_downtime: "SOP gangguan sistem",
  sop_incident: "SOP insiden",
  sop_waste: "SOP limbah medis",
};
export function blockerLabel(b: string): string {
  const at = b.indexOf(":");
  const kind = at < 0 ? b : b.slice(0, at);
  const rest = at < 0 ? "" : b.slice(at + 1);
  if (kind === "checklist") {
    if (rest === "not_seeded") return "Daftar penyiapan belum dibuat";
    const [item, branch] = rest.split("@");
    const label = ITEM_LABEL[item as ChecklistItemKey] ?? item;
    return branch ? `${label} (cabang ${branch}) belum selesai` : `${label} belum selesai`;
  }
  if (kind === "vendor") return VENDOR_LABEL[rest] ?? (rest.startsWith("placeholder:") ? `Profil perusahaan masih berisi contoh: ${rest.slice(12)}` : rest.startsWith("storage_undeclared:") ? `Lokasi penyimpanan belum dinyatakan: ${rest.slice(19)}` : `Profil vendor: ${rest}`);
  if (kind === "clinical") return `${CLINICAL_LABEL[rest] ?? rest} belum disetujui (Kepatuhan klinik)`;
  // HYG-014 (PR-59, DEC-045): the processor agreement is checked again at go-live.
  if (kind === "agreement") return "Perjanjian pengolahan data belum berlaku (disetujui klinik di Kepatuhan)";
  return b;
}

// 0402: the counts of vendor_console_onboarding_facts as one line beside a point. A count is what was found, never a tick.
type Facts = {
  branches: { id: string; address: boolean; open_days: number; rooms: number }[]; services: number; services_no_price: number; services_no_staff: number;
  staff: number; credentials_waiting: number; credentials_ok: number; tax_set: boolean; payment_methods_set: boolean; whatsapp: boolean; satusehat: boolean;
};
// Ticked although the clinic's own data still says otherwise: the point stays a person's word, the page says what does not fit.
export function factMissing(f: Facts, item: string, branchId: string | null): boolean {
  switch (item) {
    case "branch_setup": { const b = f.branches.find((x) => x.id === branchId); return !!b && (!b.address || b.open_days === 0 || b.rooms === 0); }
    case "staff_credentials": return f.credentials_ok === 0 || f.credentials_waiting > 0;
    case "catalog": return f.services === 0 || f.services_no_price > 0 || f.services_no_staff > 0;
    case "entity_tax": return !f.tax_set;
    case "money_settings": return !f.payment_methods_set;
    case "waba": return !f.whatsapp;
    case "satusehat": return !f.satusehat;
    default: return false;
  }
}
export function factLine(f: Facts, item: string, branchId: string | null): string | null {
  switch (item) {
    case "branch_setup": {
      const b = f.branches.find((x) => x.id === branchId);
      return b ? `Alamat ${b.address ? "terisi" : "kosong"}, buka ${b.open_days} hari seminggu, ${b.rooms} ruang` : null;
    }
    case "staff_credentials": return `${f.staff} staf, ${f.credentials_ok} izin sudah diperiksa${f.credentials_waiting > 0 ? `, ${f.credentials_waiting} menunggu diperiksa` : ""}`;
    case "catalog": return `${f.services} layanan aktif${f.services_no_price > 0 ? `, ${f.services_no_price} tanpa harga` : ""}${f.services_no_staff > 0 ? `, ${f.services_no_staff} tanpa staf` : ""}`;
    case "entity_tax": return f.tax_set ? "Status PKP sudah dipilih" : "Status PKP belum dipilih";
    case "money_settings": return f.payment_methods_set ? "Cara bayar sudah disimpan" : "Cara bayar belum disimpan";
    case "waba": return f.whatsapp ? "WhatsApp sudah dihubungkan" : "WhatsApp belum dihubungkan";
    case "satusehat": return f.satusehat ? "SATUSEHAT sudah dihubungkan" : "SATUSEHAT belum dihubungkan";
    default: return null;
  }
}
