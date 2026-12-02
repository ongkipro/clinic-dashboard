// The roles a staff admin offers on Undang and Ubah Peran (IAM-11): the Owner any role; Admin Pusat the Level 3
// roles it assigns directly (role_assign turns any other into a request, so the list does not offer them).
import { ROLE_LABEL } from "../../../components/shell/nav";

const ADMIN_PUSAT_ROLES = ["manager", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"];
const BRANCH_ROLES = new Set(["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"]);

export const roleChoices = (isOwner: boolean) =>
  Object.entries(ROLE_LABEL)
    .filter(([r]) => isOwner || ADMIN_PUSAT_ROLES.includes(r))
    .map(([value, label]) => ({ value, label, branch: BRANCH_ROLES.has(value) }));
