// The words of Pemulihan Akses in the console. Pure: read by the page and its forms.
export type RecoveryState = "wanted" | "checked" | "open" | "used" | "rejected" | "cancelled" | "expired";
export type ClinicContact = { name: string; position: string; whatsapp: string | null; email: string | null; changed_at: string; recent: boolean };
export type RecoveryRow = {
  id: string; state: RecoveryState; tenant_id: string | null; clinic: string | null; person: string | null; owner: boolean;
  created_at: string; expires_at: string; closed_at: string | null; close_reason: string | null;
  wanted_by: string | null; wanted_note: string | null;
  asked_by: string | null; asked_at: string | null; reached_by: string | null; met_by: string | null; note: string | null;
  approved_by: string | null; approved_at: string | null; reviewed_by: string | null; reviewed_at: string | null;
  mine: boolean; // asked by the reader
  self: boolean; // about the reader's own account
  contact: ClinicContact | null;
};
export const STATE: Record<RecoveryState, { label: string; tone: "warning" | "info" | "success" | "neutral" | "danger" }> = {
  wanted: { label: "Perlu diperiksa", tone: "warning" },
  checked: { label: "Menunggu persetujuan", tone: "warning" },
  open: { label: "Tautan aktif", tone: "info" },
  used: { label: "Akses dipulihkan", tone: "success" },
  rejected: { label: "Ditolak", tone: "danger" },
  cancelled: { label: "Dibatalkan", tone: "neutral" },
  expired: { label: "Kedaluwarsa", tone: "neutral" },
};
export const REACHED = { phone: "Telepon", whatsapp: "WhatsApp", email: "Email", in_person: "Bertemu langsung" } as const;
export const MET = { video: "Panggilan video", in_person: "Bertemu langsung" } as const;
