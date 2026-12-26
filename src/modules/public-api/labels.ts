// Words and shapes of the public API that pages and forms share; no server code.
export type KeyKind = "browser" | "server";
export const SCOPES = ["site:read", "slots:read", "bookings:write"] as const;
export type Scope = (typeof SCOPES)[number];
export const KIND_LABEL: Record<KeyKind, string> = { browser: "Kunci halaman web", server: "Kunci server" };
export const SCOPE_LABEL: Record<Scope, string> = { "site:read": "Membaca isi situs", "slots:read": "Membaca jam kosong", "bookings:write": "Membuat janji" };
export type KeyState = "live" | "ended" | "withdrawn";
export const KEY_STATE: Record<KeyState, { label: string; tone: "success" | "neutral" }> = {
  live: { label: "Aktif", tone: "success" }, ended: { label: "Masa berlaku habis", tone: "neutral" }, withdrawn: { label: "Dicabut", tone: "neutral" },
};
export const MAX_KEYS = 5;
export type ApiKeyRow = {
  id: string; kind: KeyKind; name: string; hint: string; scopes: Scope[]; origins: string[]; expiresAt: string; createdAt: string; createdBy: string;
  lastUsedOn: string | null; withdrawnAt: string | null; byVendor: boolean; note: string | null; state: KeyState;
};

const DAY = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
export const dayText = (iso: string) => DAY.format(new Date(iso.length === 10 ? `${iso}T00:00:00+07:00` : iso));
/** The last day a key works: it ends at the midnight after it. */
export const lastDay = (expiresAt: string) => DAY.format(new Date(Date.parse(expiresAt) - 1));

/** "https://www.klinikanda.co.id/kontak" becomes its origin; null for anything the browser would not send as an https Origin of a real domain. */
export function originOf(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return u.protocol === "https:" && !u.username && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/.test(u.hostname) ? u.origin : null;
  } catch {
    return null;
  }
}
