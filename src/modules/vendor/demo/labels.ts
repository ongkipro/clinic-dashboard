// Ajukan Demo applications (HYG-AUDIT-94, RES2 §3.3.4): the closed vocabularies of drizzle/0185_site_demo_applications.sql and their
// Indonesian labels, shared by the site form, its endpoint and the vendor console. Pure (no server import): client components use it.
export const DEMO_ROLES = ["owner", "manajer", "dokter", "lainnya"] as const;
export type DemoRole = (typeof DEMO_ROLES)[number];
export const ROLE_LABEL: Record<DemoRole, string> = { owner: "Owner", manajer: "Manajer", dokter: "Dokter", lainnya: "Lainnya" };

export const BRANCH_BANDS = ["1", "2-3", "4-5", "6+"] as const;
export type BranchBand = (typeof BRANCH_BANDS)[number];
export const BRANCH_LABEL: Record<BranchBand, string> = { "1": "1 cabang", "2-3": "2–3 cabang", "4-5": "4–5 cabang", "6+": "Lebih dari 5 cabang" };

export const DEMO_STATES = ["baru", "dihubungi", "demo", "penawaran", "ditolak", "jadi_tenant"] as const;
export type DemoState = (typeof DEMO_STATES)[number];
export const STATE_LABEL: Record<DemoState, string> = {
  baru: "Baru",
  dihubungi: "Dihubungi",
  demo: "Demo",
  penawaran: "Penawaran",
  ditolak: "Ditolak",
  jadi_tenant: "Bergabung",
};
// UI-3: colour + symbol + word (StatusBadge tones). A new application waits for someone; a closed one is locked or done.
export const STATE_TONE: Record<DemoState, "warning" | "neutral" | "locked" | "success"> = {
  baru: "warning",
  dihubungi: "neutral",
  demo: "neutral",
  penawaran: "neutral",
  ditolak: "locked",
  jadi_tenant: "success",
};

// "0812 3456 7890", "62812…" or "+62812…" as the database keeps it; anything else stays as written and is refused there.
export const waNumber = (v: string): string => {
  const d = v.replace(/[\s().-]/g, "");
  return /^(\+?62|0)8\d+$/.test(d) ? `+62${d.replace(/^(\+?62|0)/, "")}` : d;
};

export const isDemoState = (v: unknown): v is DemoState => typeof v === "string" && (DEMO_STATES as readonly string[]).includes(v);

// What vendor_console_demo_application_clear (0228) leaves in place of the number: no real number, so it marks a cleared application.
export const CLEARED_NAME = "Data dihapus";
export const CLEARED_WHATSAPP = "+6280000000000";
// ACCESS-14: an application is kept 12 months after its last change, then cleared (0334, data_clearing_rules). Told by hand 3x24 hours before.
export const KEEP_MONTHS = 12;
export const TOLD_CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", email: "Email", phone: "Telepon", unreachable: "Tidak bisa dihubungi" };
export const CONSENT_CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", phone: "Telepon", email: "Email", meeting: "Bertemu langsung" };
export function pastKeep(changedAt: string, now: Date): boolean {
  const d = new Date(changedAt);
  d.setUTCMonth(d.getUTCMonth() + KEEP_MONTHS);
  return d <= now;
}

// Where an application came from (site_demo_applications.source; the site form writes `situs`).
export const SOURCE_LABEL: Record<string, string> = { situs: "Formulir Ajukan Demo di situs KlinikMu", konsol: "Ditulis tim KlinikMu" };
