// Account recovery through KlinikMu (IAM-15; drizzle/0415): an Owner, an account used in several clinics, a person of the team. One console person checks
// who the caller is and asks, another Pemilik Platform approves, which makes the one-time link (30 minutes). The token is made here; only its SHA-256 is
// stored, and the link is returned once. The database decides who may, logs every outcome and checks everything again when the link is used.
import type pg from "pg";
import { newRecoveryToken } from "../../../auth/recovery";
import { hashToken } from "../../org/staff/staff";
import { call, type ConsoleCall, type Result } from "../tenants/tenants";
import type { ClinicContact, RecoveryRow } from "./labels";

export type RecoveryPage = {
  me: string;
  approvers: number; // active Pemilik Platform with an authenticator
  rows: RecoveryRow[];
  clinic: { id: string; name: string | null; closed: boolean; contact: ClinicContact | null; people: { id: string; name: string }[] } | null;
  team: { id: string; name: string }[] | null; // null: not a Pemilik Platform
};
export const readRecoveries = (db: pg.Pool, c: ConsoleCall, tenantId: string | null) =>
  call<RecoveryPage>(db, `select vendor_console_recovery_list($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });

export type Ask = { requestId: string | null; tenantId: string | null; staffId: string | null; vendorStaffId: string | null; reached: string; met: string; nameOk: boolean; note: string };
export const askRecovery = (db: pg.Pool, c: ConsoleCall, a: Ask) =>
  call<{ id: string }>(db, `select vendor_console_recovery_ask($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) as r`,
    [c.token, c.ip, a.requestId, a.tenantId, a.staffId, a.vendorStaffId, a.reached, a.met, a.nameOk, a.note], { tenant: a.tenantId, object: a.requestId });

// `token` only after an approval: the caller builds the link and never logs or stores it. `vendor`: which host the link belongs to.
export async function decideRecovery(db: pg.Pool, c: ConsoleCall, id: string | null, approve: boolean, reason: string): Promise<Result<{ token?: string; vendor: boolean }>> {
  const token = approve ? newRecoveryToken() : undefined;
  const r = await call<{ vendor: boolean }>(db, `select vendor_console_recovery_decide($1, $2, $3, $4, $5, $6) as r`,
    [c.token, c.ip, id, approve, token ? hashToken(token) : null, reason], { object: id });
  return r.ok ? { ok: true, data: { token, vendor: r.data.vendor } } : r;
}
/** `review`: the check after use; otherwise the request, and a link already made, is withdrawn. */
export const closeRecovery = (db: pg.Pool, c: ConsoleCall, id: string | null, review: boolean) =>
  call<object>(db, `select vendor_console_recovery_close($1, $2, $3, $4) as r`, [c.token, c.ip, id, review], { object: id });
