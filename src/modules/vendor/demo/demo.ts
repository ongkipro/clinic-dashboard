// Ajukan Demo applications (HYG-AUDIT-94, RES2-20, §3.3.4; DEC-219). The site endpoint stores one through
// site_demo_application_submit (clinic_app, unbound); the vendor console reads and works the queue only through the vendor_console_*
// entry points of drizzle/0185 (platform_owner and onboarding), which log every outcome and re-check the caller's authority before
// every exit (HYG-008b; a refusal there is logged in its own transaction by `call`).
import type pg from "pg";
import type { Queryable } from "../../../lib/each-tenant";
import { ipQuotaKey } from "../../../lib/turnstile";
import { hmacHex } from "../../public-site/booking/db";
import { call, type ConsoleCall } from "../tenants/tenants";
import type { BranchBand, DemoRole, DemoState } from "./labels";

export type DemoApplicationRow = {
  id: string; created_at: string; clinic_name: string; city: string; branch_band: BranchBand; contact_name: string; contact_role: DemoRole;
  state: DemoState; state_changed_at: string;
  // 0334: told_at: the notice of the coming clearing after the last status; tell_after: cleared, and the number is kept only to say so
  cleared_at: string | null; told_at: string | null; tell_after: boolean;
  // 0405: the next date, who holds it (a member of tim KlinikMu), and the clinic it became
  follow_up_on: string | null; assigned_to: string | null; tenant_id: string | null;
};
export type DemoApplicationList = { rows: DemoApplicationRow[]; counts: Record<DemoState, number>; cleared: number }; // 0614: rows and counts leave out what was cleared, except who must still be told
export type DemoApplication = DemoApplicationRow & {
  source: string; whatsapp: string; email: string | null; current_system: string | null; notes: string | null; consent_at: string; privacy_version: string; told_channel: string | null;
  assigned_id: string | null; consent_channel: string | null;
};
export type DemoEvent = { at: string; staff: string; from: DemoState; to: DemoState; note: string | null };

export function demoApplications(db: pg.Pool, c: ConsoleCall, state: DemoState | null) {
  return call<DemoApplicationList>(db, `select vendor_console_demo_applications($1, $2, $3) as r`, [c.token, c.ip, state], { object: null });
}

export function demoApplication(db: pg.Pool, c: ConsoleCall, id: string | null) {
  return call<{ application: DemoApplication; events: DemoEvent[]; staff: { id: string; name: string }[] }>(db, `select vendor_console_demo_application($1, $2, $3) as r`, [c.token, c.ip, id], { object: id });
}

// `expected`: the state the editor showed (a change by someone else in between is refused as stale_state).
export function setDemoApplication(db: pg.Pool, c: ConsoleCall, id: string | null, state: string, expected: string, note: string) {
  return call<{ state: DemoState }>(db, `select vendor_console_demo_application_set($1, $2, $3, $4, $5, $6) as r`,
    [c.token, c.ip, id, state, expected, note], { object: id });
}

// ACCESS-14: the applicant asked to be removed. Name, clinic, city, contacts and notes go; the state, dates and consent stay.
export function clearDemoApplication(db: pg.Pool, c: ConsoleCall, id: string | null, expected: string) {
  return call(db, `select vendor_console_demo_application_clear($1, $2, $3, $4) as r`, [c.token, c.ip, id, expected], { object: id });
}

// 0334: the applicant was told by hand, `before` (the daily job clears 3x24 hours later) or `after` the clearing (the number goes now).
export function tellDemoApplication(db: pg.Pool, c: ConsoleCall, id: string | null, phase: string, channel: string, expected: string) {
  return call(db, `select vendor_console_demo_application_told($1, $2, $3, $4, $5, $6) as r`, [c.token, c.ip, id, phase, channel, expected], { object: id });
}

// 0405: a clinic that asked by phone, WhatsApp, email or in person, entered by hand with how and when it agreed to be contacted.
export type DemoByHand = {
  clinic: string; city: string; branches: string; name: string; role: string; whatsapp: string; email: string; system: string; notes: string;
  channel: string; agreedOn: string | null; followUpOn: string | null;
};
export function addDemoApplication(db: pg.Pool, c: ConsoleCall, key: string, a: DemoByHand, privacyVersion: string) {
  return call<{ id: string }>(db, `select vendor_console_demo_application_add($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) as r`,
    [c.token, c.ip, key, a.clinic, a.city, a.branches, a.name, a.role, a.whatsapp, a.email, a.system, a.notes, a.channel, a.agreedOn, a.followUpOn, privacyVersion], { object: null });
}
export function followDemoApplication(db: pg.Pool, c: ConsoleCall, id: string | null, followUpOn: string | null, assignedTo: string | null, seen: { on: string | null; by: string | null }) {
  // `seen`: what the form showed; a change by someone else since is refused as stale_follow (0436).
  return call<object>(db, `select vendor_console_demo_application_follow($1, $2, $3, $4, $5, $6, $7) as r`, [c.token, c.ip, id, followUpOn, assignedTo, seen.on, seen.by], { object: id });
}

// The daily job (0264, 0334): empties applications past their period whose applicant was told 3x24 hours before. Answers how many.
export async function clearDueDemoApplications(db: Queryable): Promise<number> {
  return (await db.query<{ n: number }>(`select demo_application_clear_due() as n`)).rows[0].n;
}

// The site's own applications are counted by this source (DEC-219 (3): no analytics).
export const SITE_SOURCE = "situs";

export type DemoApplicationInput = {
  name: string; role: string; clinic: string; city: string; branches: string; whatsapp: string; email: string; system: string; notes: string; consent: boolean;
};
export type SubmitResult = { ok: true } | { ok: false; reason: "invalid"; field: string } | { ok: false; reason: "rate_limited" };

// The public write. `ip` is the caller's address (src/lib/turnstile.ts publicClientIp). Only a keyed one-way hash of its quota key
// reaches the database: the IPv4 address, or the IPv6 /64 (ipQuotaKey), so rotating through one /64 does not escape the quota. The
// hash uses the booking HMAC key under its own prefix, so a site hash never equals a booking one; the address is not stored.
// The database checks every field again and names the first bad one; any other failure (configuration, database) is thrown.
export async function submitDemoApplication(
  db: pg.Pool, a: DemoApplicationInput, ip: string, privacyVersion: string, env: Partial<Record<string, string>> = process.env,
): Promise<SubmitResult> {
  const ipHash = hmacHex(`site_demo_ip:${ipQuotaKey(ip)}`, env);
  try {
    await db.query(`select site_demo_application_submit($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [SITE_SOURCE, a.name, a.role, a.clinic, a.city, a.branches, a.whatsapp, a.email, a.system, a.notes, a.consent, privacyVersion, ipHash]);
    return { ok: true };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    const invalid = err.code === "22023" ? /^ERR_INVALID_INPUT: ([a-z_]+)$/.exec(err.message ?? "") : null;
    if (invalid) return { ok: false, reason: "invalid", field: invalid[1] };
    if (err.code === "55000" && (err.message ?? "").startsWith("ERR_RATE_LIMITED: ")) return { ok: false, reason: "rate_limited" };
    throw e;
  }
}
