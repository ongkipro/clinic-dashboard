// What this person can switch to (17 Navigation: Ganti Peran, Ganti Cabang and Ganti Klinik only where there is a choice), plus the Owner
// grants that wait for their answer. A waiting grant is answered on Ganti Peran, so that page stays listed for a person with one role
// (DEC-031 D7). Shared by Saya, Ganti Peran, Bantuan and Profil & Keamanan, so all four offer the same links.
import "server-only";
import { type NavPage, sayaFor } from "../../../components/shell/nav";
import { withTenantContext } from "../../../db/rls/context";
import type { ActiveContext } from "../../../modules/org/context/context";
import { appPool } from "../../../modules/org/context/store";
import { myOwnerGrants } from "../../../modules/org/roles/roles";

export const waitingGrants = async (a: ActiveContext) => withTenantContext(await appPool(), a.context, (db) => myOwnerGrants(db));

export async function sayaPages(a: ActiveContext): Promise<{ pages: NavPage[]; grants: number }> {
  const grants = (await waitingGrants(a)).length;
  return {
    grants,
    pages: sayaFor(a.context.actingRole, { roles: a.roles.length > 1 || grants > 0, branches: a.branches.length > 1, clinics: a.clinics.length > 1 }),
  };
}

// Ganti Peran and Ganti Cabang for a sentence elsewhere.
export const roleAndBranch = (pages: NavPage[]) => pages.filter((p) => p.id === "ganti-peran" || p.id === "ganti-cabang");
