// Ubah Nama: the company name of a clinic and its history (0554). Until the clinic's first KlinikMu bill one person changes it; afterwards another
// Pemilik Platform approves. A bill keeps the name it was issued to.
import type pg from "pg";
import { call, type ConsoleCall } from "./tenants";

export type NameChange = {
  id: string; old_name: string; new_name: string; reason: string; state: "pending" | "applied" | "rejected" | "cancelled"; mine: boolean;
  requested_by: string | null; requested_at: string; decided_by: string | null; decided_at: string | null; decision_reason: string | null;
};
/** billed: a second person must approve. bills: the bills issued to another name than today's. */
export type ClinicNames = { billed: boolean; rows: NameChange[]; bills: Record<string, string> };

export const clinicNames = (db: pg.Pool, c: ConsoleCall, tenantId: string) =>
  call<ClinicNames>(db, `select vendor_console_clinic_names($1, $2, $3) as r`, [c.token, c.ip, tenantId], { tenant: tenantId });
/** `seen`: the name on the page the person looked at. */
export const changeClinicName = (db: pg.Pool, c: ConsoleCall, tenantId: string | null, seen: string, name: string, reason: string) =>
  call<{ id: string; state: "pending" | "applied" }>(db, `select vendor_console_clinic_name_change($1, $2, $3, $4, $5, $6) as r`, [c.token, c.ip, tenantId, seen, name, reason], { tenant: tenantId });
export const decideClinicName = (db: pg.Pool, c: ConsoleCall, changeId: string | null, approve: boolean, reason: string) =>
  call<{ state: "applied" | "rejected" }>(db, `select vendor_console_clinic_name_decide($1, $2, $3, $4, $5) as r`, [c.token, c.ip, changeId, approve, reason], { object: changeId });
export const cancelClinicName = (db: pg.Pool, c: ConsoleCall, changeId: string | null) =>
  call<object>(db, `select vendor_console_clinic_name_cancel($1, $2, $3) as r`, [c.token, c.ip, changeId], { object: changeId });

/** The clinic's own side (Tagihan Server): the bills issued to another name than today's. */
export const serverBillNames = async (db: pg.ClientBase): Promise<Record<string, string>> => (await db.query(`select server_bill_names() as r`)).rows[0].r;
