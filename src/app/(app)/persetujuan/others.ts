// Detects when an approval blocked on the requester has no other active eligible approver in the clinic.
// Pure check over staff rows plus one guarded reader; never alters the non-self-approval rule.
import type pg from "pg";
import type { Role } from "../../../auth/policy";
import { APPROVAL_TYPES, type InboxDetail } from "../../../modules/approvals/inbox";
import { listStaff, type StaffRow } from "../../../modules/org/staff/staff";
import { guarded } from "../ringkasan/owner/guard";

const BRANCH_ROLES = new Set<Role>(["manager", "facility_head", "records_officer"]);
const CLINIC_WIDE_TYPES = new Set(["catalog_clinical_review", "catalog_materials_review"]);

export function nobodyElse(
  d: Pick<InboxDetail, "type" | "branchId" | "approverRoles">,
  staff: readonly StaffRow[],
  me: string,
): boolean {
  const roles = APPROVAL_TYPES[d.type]?.approverRoles ?? d.approverRoles;
  const ignoreBranch = d.branchId === null || CLINIC_WIDE_TYPES.has(d.type);
  return !staff.some(
    (s) =>
      s.active &&
      s.staffId !== me &&
      s.roles.some(
        (r) =>
          roles.includes(r.role) &&
          (ignoreBranch || !BRANCH_ROLES.has(r.role) || r.branchIds.includes(d.branchId!)),
      ),
  );
}

/** True only when this reader sees all staff of the clinic and no other active member may decide this request. */
export async function waitsForNobody(
  db: pg.ClientBase,
  d: Pick<InboxDetail, "type" | "branchId" | "approverRoles">,
  actor: { staffId: string; role: Role },
): Promise<boolean> {
  if (actor.role !== "owner" && actor.role !== "manager" && actor.role !== "facility_head") return false;
  const staff = await guarded(db, "approval:others", async () => {
    if (actor.role !== "owner") {
      const n = Number((await db.query<{ n: string }>(`select count(*) as n from branches`)).rows[0]?.n ?? 0);
      if (n !== 1) return null;
    }
    return listStaff(db);
  });
  return staff !== null && nobodyElse(d, staff, actor.staffId);
}
