// The roles a staff admin offers on Undang and Ubah Peran (IAM-11): the Owner any role; Admin Pusat assigns the Level 3 roles
// directly. On Ubah Peran Admin Pusat also sees every other role as a request: role_assign turns it into a pending role request
// that the Owner decides on /staf (Permintaan Peran). Undang offers only the direct roles (staff_invite has no request path).
import { ROLE_LABEL } from "../../../components/shell/nav";

// role_assign's Level 3 list (0048): Admin Pusat assigns these directly; any other role becomes a request for the Owner.
const ADMIN_PUSAT_ROLES = ["manager", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"];
const BRANCH_ROLES = new Set(["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"]);

export type RoleChoice = { value: string; label: string; branch: boolean; request: boolean };

const choice = (isOwner: boolean, [value, label]: [string, string]): RoleChoice =>
  ({ value, label, branch: BRANCH_ROLES.has(value), request: !isOwner && !ADMIN_PUSAT_ROLES.includes(value) });

// Pilot scope (DEC-156): Undang offers the roles a single beauty clinic staffs: owner-side finance and purchasing (Pemasok, PO and
// Retur need it), the facility head (penanggung jawab; grants RME access, Permenkes 24/2022 Pasal 30(1–2)), the records officer (a
// PMIK, not a doctor; left unassigned when the clinic has none, Pasal 30(7)), floor and clinical roles. The chain roles (Admin Pusat,
// central CS, marketing, auditor) stay in SQL, nav and Ubah Peran, so turning one on later is a one-line change here.
// lazy: pilot ceiling for one clinic; drop the filter (or read a tenant setting) when a chain tenant onboards.
export const PILOT_ROLES = new Set(["owner", "manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist", "finance", "purchasing"]);

export const roleChoices = (isOwner: boolean) =>
  Object.entries(ROLE_LABEL)
    .filter(([r]) => PILOT_ROLES.has(r) && (isOwner || ADMIN_PUSAT_ROLES.includes(r)))
    .map((e) => choice(isOwner, e));

// Ubah Peran: the Owner every role; Admin Pusat every role, the non-Level 3 ones marked as a request (IAM-11).
export const assignChoices = (isOwner: boolean) => Object.entries(ROLE_LABEL).map((e) => choice(isOwner, e));
