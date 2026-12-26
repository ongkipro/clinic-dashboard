// The roles a staff admin offers on Undang and Ubah Peran (IAM-11): the Owner any role; Admin Pusat assigns the Level 3 roles
// directly. On Ubah Peran Admin Pusat also sees every other role as a request: role_assign turns it into a pending role request
// that the Owner decides on /staf (Permintaan Peran). Undang offers only the direct roles (staff_invite has no request path).
import { type Role, TOTP_ROLES } from "../../../auth/policy";
import { ROLE_LABEL } from "../../../components/shell/nav";

// role_assign's Level 3 list (0048): Admin Pusat assigns these directly; any other role becomes a request for the Owner.
const ADMIN_PUSAT_ROLES = ["manager", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"];
const BRANCH_ROLES = new Set(["manager", "facility_head", "records_officer", "fo_cashier", "bc", "doctor", "nurse", "therapist", "pharmacist"]);

// What the role does, for somebody who invites staff for the first time (Undang Staf, d-start).
const ROLE_HINT: Partial<Record<string, string>> = {
  owner: "Melihat semua, termasuk uang. Mengatur klinik dan menyetujui.",
  manager: "Mengurus satu cabang: jadwal staf, katalog, persetujuan harian.",
  facility_head: "Dokter yang bertanggung jawab atas layanan klinis. Memeriksa izin staf dan dokumen klinis.",
  records_officer: "Mengurus rekam medis. Boleh kosong bila klinik tidak punya.",
  fo_cashier: "Menerima pasien, membuat janji, dan menerima pembayaran.",
  bc: "Beauty Consultant: mendampingi pasien memilih perawatan.",
  doctor: "Memeriksa pasien, menulis resep, dan melakukan tindakan.",
  nurse: "Mengerjakan tindakan sesuai pelimpahan dokter.",
  therapist: "Mengerjakan perawatan kulit dan tubuh.",
  pharmacist: "Menyiapkan dan menyerahkan obat dan produk, mencatat stok.",
  finance: "Pajak, buku besar, gaji komisi, dan pembayaran pemasok.",
  purchasing: "Memesan dan menerima barang dari pemasok.",
};

// Tell the person before the first day: without the app a TOTP role cannot sign in, and a nurse or therapist cannot sign the own note.
const authenticator = (role: string) =>
  TOTP_ROLES.has(role as Role) ? " Masuk memakai aplikasi autentikator di ponsel." : role === "nurse" || role === "therapist" ? " Perlu aplikasi autentikator di ponsel untuk menandatangani catatan tindakan." : "";

export type RoleChoice = { value: string; label: string; branch: boolean; request: boolean; hint?: string };

const choice = (isOwner: boolean, [value, label]: [string, string]): RoleChoice =>
  ({ value, label, branch: BRANCH_ROLES.has(value), request: !isOwner && !ADMIN_PUSAT_ROLES.includes(value), hint: ROLE_HINT[value] && ROLE_HINT[value] + authenticator(value) });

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

// Terima Kembali: the roles of Undang, and those the person held before as far as this admin may give them.
export const returnChoices = (isOwner: boolean, held: readonly { role: string }[]) =>
  Object.entries(ROLE_LABEL)
    .filter(([r]) => (PILOT_ROLES.has(r) || held.some((h) => h.role === r)) && (isOwner || ADMIN_PUSAT_ROLES.includes(r)))
    .map((e) => choice(isOwner, e));

// Ubah Peran: the Owner every role; Admin Pusat every role, the non-Level 3 ones marked as a request (IAM-11).
export const assignChoices = (isOwner: boolean) => Object.entries(ROLE_LABEL).map((e) => choice(isOwner, e));

// ACCESS-01: one person is not the records officer and also BC, FO/Kasir or CS (staff_roles_conflict, 0214). The held role that stands in the
// way of `role`; without `role`, a pair the person holds from before the rule.
const DESK_ROLES = ["bc", "fo_cashier", "central_cs"];
export function roleConflict(held: readonly { role: string }[], role?: string): string | undefined {
  const has = (r: string) => held.some((h) => h.role === r);
  const desk = DESK_ROLES.find(has);
  if (role === undefined) return has("records_officer") ? desk : undefined;
  return role === "records_officer" ? desk : DESK_ROLES.includes(role) && has("records_officer") ? "records_officer" : undefined;
}

// The role as a staff name's own bracket writes it ("dr. Hendra (Penanggung Jawab)"), for PersonCell: the page shows the role beside it.
export const bracketRole = (roles: readonly { role: keyof typeof ROLE_LABEL }[]) =>
  roles[0] && (roles[0].role === "bc" ? "Beauty Consultant" : ROLE_LABEL[roles[0].role].replace(/ Klinik$/, ""));
// A page that shows no role beside the name: the bracket goes under it as the muted line ("Tiara Anindya" · "Beauty Consultant").
export function nameAndRole(name: string): { name: string; detail?: string } {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(name);
  return m ? { name: m[1], detail: m[2] } : { name };
}
