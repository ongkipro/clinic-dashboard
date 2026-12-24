// Onboarding checklist labels (T-027, UX-41): item keys and the database's blocker strings as
// Indonesian text. No server imports: used by server pages and by the console's client code.
// In the order the owner works through them (ringkasan/owner/go-live.ts), so that both sides of a call read the same list.
export const CHECKLIST_ITEMS = ["branch_setup", "staff_credentials", "catalog", "entity_tax", "money_settings", "payment_port", "waba", "satusehat"] as const;
export type ChecklistItemKey = (typeof CHECKLIST_ITEMS)[number];
/** Place of an item key or a `checklist:<item>` blocker in that order; every other blocker (the clinic's papers, the vendor's own) comes after. */
export const checklistPlace = (code: string) => {
  const at = CHECKLIST_ITEMS.indexOf(code.replace(/^checklist:/, "").split("@")[0] as ChecklistItemKey);
  return at < 0 ? CHECKLIST_ITEMS.length : at;
};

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
};
const VENDOR_LABEL: Record<string, string> = {
  vendor_staff_maker_checker: "Tim vendor belum dua orang (Pemilik Platform dan Keuangan Vendor aktif dengan 2FA)",
  profile_missing: "Profil vendor belum diisi",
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
    if (rest === "not_seeded") return "Ceklis onboarding belum dibuat";
    const [item, branch] = rest.split("@");
    const label = ITEM_LABEL[item as ChecklistItemKey] ?? item;
    return branch ? `${label} (cabang ${branch}) belum selesai` : `${label} belum selesai`;
  }
  if (kind === "vendor") return VENDOR_LABEL[rest] ?? (rest.startsWith("placeholder:") ? `Profil vendor masih placeholder: ${rest.slice(12)}` : rest.startsWith("storage_undeclared:") ? `Lokasi penyimpanan belum dinyatakan: ${rest.slice(19)}` : `Profil vendor: ${rest}`);
  if (kind === "clinical") return `${CLINICAL_LABEL[rest] ?? rest} belum disetujui (Kepatuhan klinik)`;
  // HYG-014 (PR-59, DEC-045): the processor agreement is checked again at go-live.
  if (kind === "agreement") return "Perjanjian pengolahan data belum berlaku (disetujui klinik di Kepatuhan)";
  return b;
}

