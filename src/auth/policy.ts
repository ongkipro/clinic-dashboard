// Staff sign-in policy (IAM-1, IAM-7, RATE-2, PR-3). Pure decisions; src/auth/server.ts
// wires them into Better Auth.

// Role keys follow the 07 matrix (one key per column). T-007 stores them in staff_roles.
export const ROLES = [
  "owner",
  "admin_pusat",
  "manager",
  "facility_head",
  "records_officer",
  "fo_cashier",
  "central_cs",
  "bc",
  "doctor",
  "nurse",
  "therapist",
  "pharmacist",
  "finance",
  "marketing",
  "purchasing",
  "auditor",
] as const;
export type Role = (typeof ROLES)[number];

// IAM-1 / PR-3: these roles need a verified TOTP before any tenant page or API is
// usable. Vendor roles (IAM-10) all need TOTP too; the vendor console (T-020/T-021)
// enforces that for vendor_staff accounts.
export const TOTP_ROLES: ReadonlySet<Role> = new Set([
  "owner",
  "admin_pusat",
  "manager",
  "doctor",
  "finance",
  "facility_head",
  "records_officer",
  "auditor",
  "central_cs",
]);

// A background refresh (a polling screen, e.g. Hari Ini) sets this cookie around its own request: the session gate and
// the lock still apply to it, but it does not count as user activity (never stamps last_active_at). It can only make a
// session lock sooner, never later. Not a secret; any value marks the request.
export const PASSIVE_COOKIE = "clinic_poll";

// IAM-7 / CD-10: fixed rule (class F, not a setting).
export const IDLE_LOCK_ROLES: ReadonlySet<Role> = new Set(["fo_cashier"]);
export const IDLE_LOCK_MS = 120_000;
// The clinic shell reports real input at most this often (src/components/shell/activity.tsx, HYG-AUDIT-120). It is also
// how much earlier than the limit after the last input a session can lock, so it stays well under IDLE_LOCK_MS.
export const ACTIVITY_REPORT_MS = 15_000;

// PR-38 SET-35 `batas_sesi`: every other clinic role locks after this many idle minutes, per tenant (bounds 5–60,
// default 15; the registry row). A value that is absent, unreadable or out of bounds is the default, never "no lock".
export const SESSION_IDLE_DEFAULT_MIN = 15;
export function sessionIdleMs(minutes: unknown): number {
  const ok = typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 5 && minutes <= 60;
  return (ok ? minutes : SESSION_IDLE_DEFAULT_MIN) * 60_000;
}

// The one limit of an account, as the gate below applies it: the page covers itself after the same time (components/shell/activity.tsx).
export const lockLimitMs = (roles: readonly Role[], idleMs?: number): number =>
  hasIdleLock(roles) ? IDLE_LOCK_MS : sessionIdleMs(typeof idleMs === "number" ? idleMs / 60_000 : undefined);

// RATE-2: ≤ 5 failed password sign-ins per account per 15 minutes.
export const LOGIN_FAILURE_LIMIT = 5;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60_000;

// IAM-1: ≥ 15 characters and a blocklist. Better Auth caps the length at 128.
export const PASSWORD_MIN = 15;
export const PASSWORD_MAX = 128;

// Common and product-specific weak passwords (compared case-insensitively, after
// removing spaces). A breached-password service would send password hashes to a third
// party, which the no-SaaS rule (H-08) forbids; extend this list instead.
const BLOCKLIST = new Set([
  "passwordpassword",
  "password12345678",
  "123456789012345",
  "1234567890123456",
  "qwertyuiopasdfgh",
  "iloveyouiloveyou",
  "klinikkecantikan",
  "klinikcantik2026",
  "passwordklinik123",
  "adminadminadmin1",
  "rahasiarahasia12",
  "selamatdatang123",
]);

export function passwordProblem(password: string, email?: string): string | undefined {
  if (password.length < PASSWORD_MIN) return `Kata sandi minimal ${PASSWORD_MIN} karakter.`;
  if (password.length > PASSWORD_MAX) return `Kata sandi maksimal ${PASSWORD_MAX} karakter.`;
  const folded = password.toLowerCase().replace(/\s+/g, "");
  if (BLOCKLIST.has(folded)) return "Kata sandi ini terlalu umum. Pilih yang lain.";
  if (new Set(folded).size < 5) return "Kata sandi ini terlalu mudah ditebak. Pilih yang lain.";
  const local = email?.split("@")[0]?.toLowerCase();
  if (local && local.length >= 4 && folded.includes(local)) {
    return "Kata sandi tidak boleh memuat alamat email Anda.";
  }
  return undefined;
}

export function requiresTotp(roles: readonly Role[]): boolean {
  return roles.some((r) => TOTP_ROLES.has(r));
}

export function hasIdleLock(roles: readonly Role[]): boolean {
  return roles.some((r) => IDLE_LOCK_ROLES.has(r));
}

// Session gate for every tenant page and API (PR-3 scenario, DEC-117 Row 2a P1): a TOTP role
// without an enrolled and session-verified second factor cannot access protected routes.
export type SessionGate = "ok" | "enrol_totp" | "reauth" | "locked";

export function sessionGate(input: {
  roles: readonly Role[];
  twoFactorEnabled: boolean;
  secondFactorAt: Date | null;
  lastActiveAt: Date;
  lockedAt: Date | null;
  now: Date;
  // SET-35 cutoff in ms for an account without an FO role (sessionIdleMs; the strictest over its tenants). Omitted:
  // the default; checked here too, so anything but whole minutes 5–60 (NaN, huge) is the default, never "no lock".
  // Never applies to an account with no clinic role (the vendor console).
  idleMs?: number;
  // The vendor console requires TOTP for every account, whatever its clinic roles (IAM-10).
  totpAlways?: boolean;
}): SessionGate {
  if (input.totpAlways || requiresTotp(input.roles)) {
    if (!input.twoFactorEnabled) return "enrol_totp";
    if (!input.secondFactorAt) return "reauth";
  }
  if (input.lockedAt) return "locked";
  const idle = input.now.getTime() - input.lastActiveAt.getTime();
  if (hasIdleLock(input.roles)) {
    if (idle >= IDLE_LOCK_MS) return "locked"; // IAM-7: fixed, and stricter than any SET-35 value (≥ 5 min)
  } else if (input.roles.length > 0 && idle > sessionIdleMs(typeof input.idleMs === "number" ? input.idleMs / 60_000 : undefined)) {
    return "locked";
  }
  return "ok";
}

// Where each role set comes from. T-007 implements this from memberships/staff_roles
// (a login holds roles per tenant; the strictest rule across its memberships applies,
// so a person who is a doctor anywhere needs TOTP everywhere).
export type RoleSource = (userId: string) => Promise<readonly Role[]>;

// "Chrome di Windows" from a user-agent string; enough to recognise one's own devices.
export function deviceLabel(ua: string | null): string {
  if (!ua) return "Perangkat tidak dikenal";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Peramban";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} di ${os}` : browser;
}
