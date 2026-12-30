// Perpanjang Paket (P18; RULEBOOK nos. 34 and 36; SET-49; migration 0220). Server code over package_extend, package_restore,
// package_extension_get and package_expiring: the database decides who may extend, the limits, the dates and the money.
import type pg from "pg";
import { call, command } from "./packages";

export type ExtendInput =
  | { kind: "patient"; days: number; reason: string } // once per package, up to SET-49
  | { kind: "clinic"; from: string; until: string; reason: string } // exactly the days lost through the clinic
  | { kind: "medical"; days: number; doctorStaffId: string; reason: string }; // the owner, up to the SET-8 maximum from the sale
export async function extendPackage(db: pg.ClientBase, key: string, packageId: string, x: ExtendInput) {
  const p: Record<string, string | number> = x.kind === "clinic" ? { kind: x.kind, from: x.from, until: x.until, reason: x.reason }
    : x.kind === "medical" ? { kind: x.kind, days: x.days, doctor_staff_id: x.doctorStaffId, reason: x.reason } : { kind: x.kind, days: x.days, reason: x.reason };
  const out = await command<{ extension_id: string; days: number; last_day: string }>(db, "package_extend", key, { package_id: packageId, extension: p },
    `select package_extend($1, $2, $3::jsonb) as r`, [key, packageId, JSON.stringify(p)]);
  return out.result;
}
// sessions and value are what the page showed: refused when the balance changed in between.
export type RestoreInput = { from: string; until: string; reason: string; sessions: number; value: number };
export async function restorePackage(db: pg.ClientBase, key: string, packageId: string, x: RestoreInput) {
  const p = { from: x.from, until: x.until, reason: x.reason, sessions: x.sessions, value: x.value };
  const out = await command<{ package_id: string; sessions: number; value: number; days: number; last_day: string }>(db, "package_restore", key,
    { package_id: packageId, restore: p }, `select package_restore($1, $2, $3::jsonb) as r`, [key, packageId, JSON.stringify(p)]);
  return out.result;
}

export type ExtensionKind = "patient" | "clinic" | "medical" | "restore";
export type PackageExtensionPage = {
  id: string; state: "active" | "expired" | "cancelled"; name: string; patient_ref: { id: string; name: string | null; mrn: string } | null;
  sold_branch: { id: string; name: string }; sold_on: string; last_day: string; today: string; ended: boolean; own_branch: boolean; restored_from_id: string | null;
  patient: { available: boolean; limit: number; used: boolean }; clinic: { available: boolean };
  medical: { available: boolean; until: string; doctors: { id: string; name: string }[] };
  restore: { available: boolean; sessions: number; value: number; closed_sessions: number; taxed: boolean; package_id: string | null };
  history: {
    id: string; kind: ExtensionKind; days: number; lost_from: string | null; lost_until: string | null; old_last_day: string; new_last_day: string;
    amount: number | null; reason: string | null; at: string; by: string | null; by_role: string; doctor: string | null;
  }[];
};
export const packageExtension = (db: pg.ClientBase, packageId: string) =>
  call(async () => (await db.query(`select package_extension_get($1) as r`, [packageId])).rows[0].r as PackageExtensionPage);
export type ExpiringPackage = {
  id: string; patient: { id: string; name: string | null; mrn: string } | null; name: string; branch: string; last_day: string; left: number; extended: boolean;
};
// Owner (every branch) and manager (own branch): unused sessions, last day at most 14 days away.
export const expiringPackages = (db: pg.ClientBase) =>
  call(async () => (await db.query(`select package_expiring() as r`)).rows[0].r as { days: number; rows: ExpiringPackage[] });
// Belum Dijadwalkan: a session left, none reserved and no appointment to come. `due_on`: from when the next session is due (package_due_on).
export type UnscheduledPackage = {
  id: string; patient: { id: string; name: string | null; mrn: string } | null; branch_id: string; branch: string; name: string; left: number;
  last_on: string | null; last_day: string; due_on: string; due: boolean; not_started: boolean;
};
export const unscheduledPackages = (db: pg.ClientBase) =>
  call(async () => (await db.query(`select package_unscheduled() as r`)).rows[0].r as { total: number; due: number; ending: number; rows: UnscheduledPackage[] });
