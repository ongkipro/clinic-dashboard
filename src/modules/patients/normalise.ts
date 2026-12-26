// How an identity number and a phone number are written; pure, so the form in the browser and the server read them the same way.
export type IdentityType = "nik" | "passport" | "kitas" | "newborn_via_guardian";

// The normalised identity number, or null when it is malformed (plan r1 P1-2).
export function normaliseIdentity(type: IdentityType, raw: string): string | null {
  const v = (raw ?? "").replace(/\s+/g, "");
  if (type === "nik") return /^[0-9]{16}$/.test(v) ? v : null;
  if (type === "passport" || type === "kitas") {
    const u = v.toUpperCase();
    return /^[A-Z0-9-]{4,30}$/.test(u) ? u : null;
  }
  return null;
}

// Phone normalisation, the same rule as patient_phone_norm in SQL.
export function normalisePhone(raw: string): string | null {
  const s = (raw ?? "").trim();
  const d = s.replace(/[^0-9]/g, "");
  const v = d.startsWith("0") ? `+62${d.slice(1)}` : d.startsWith("62") ? `+${d}` : s.startsWith("+") ? `+${d}` : null;
  return v && /^\+[1-9][0-9]{7,14}$/.test(v) ? v : null;
}

// Said under a patient search that found nobody (0574): a few digits are read as a No. RM, a phone number needs its last six.
export const phoneHint = (q: string): string => (/^[+\d\s().-]+$/.test(q.trim()) && q.replace(/\D/g, "").length < 6 ? " Untuk mencari nomor HP, ketik minimal 6 angka terakhirnya." : "");
