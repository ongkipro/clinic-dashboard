// Who stands in the roster of a branch, for Jadwal Praktik, "Ulangi Sampai" and the manager's home. A plain module: the home's core runs without server-only.
import type { StaffRow } from "../../../modules/org/staff/staff";

export const ROSTER_ROLES = ["doctor", "nurse", "therapist", "pharmacist", "bc", "fo_cashier"] as const;
export type RosterRole = (typeof ROSTER_ROLES)[number];

export type RosterStaff = { id: string; name: string; roles: RosterRole[]; until: string | null }; // until: the announced last working day (0241)
/** Everybody in the roster of a branch: active, with a roster role there. */
export function rosterStaff(everyone: readonly StaffRow[], branch: { id: string; timezone: string }): RosterStaff[] {
  const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: branch.timezone });
  return everyone
    .filter((s) => s.active)
    .map((s) => ({ id: s.staffId, name: s.name, until: s.to && dayOf.format(new Date(s.to.getTime() - 1)), roles: s.roles.filter((r) => r.branchIds.includes(branch.id) && (ROSTER_ROLES as readonly string[]).includes(r.role)).map((r) => r.role as RosterRole) }))
    .filter((s) => s.roles.length > 0);
}
