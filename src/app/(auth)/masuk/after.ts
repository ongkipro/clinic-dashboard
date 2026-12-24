"use server";
// Where a finished clinic sign-in goes (ACCOUNT-FLOWS 5), asked by the sign-in steps themselves so that nothing flashes by. In this order: an
// invitation the person left to sign in, the notice of a recovered account, the clinic and the branch when this device holds no choice that is
// valid for this person, the page they wanted or were on when the session ended, their home. The browser only proposes addresses: they are
// checked like the one of a locked screen, and what the person may see there is decided by that page as always.
import { withTenantContext } from "../../../db/rls/context";
import { NAV } from "../../../components/shell/nav";
import { lockedPage } from "../../../lib/return-to";
import { appPool, requestContext } from "../../../modules/org/context/store";
import { returnsToInvitation } from "./dipulihkan/invite-return";
import { recoveryNotice } from "./dipulihkan/notice";

const AREAS = new Set([...NAV.flatMap((g) => g.pages.map((p) => p.href.split(/[/?]/)[1])), "saya"].filter(Boolean));

/** `wanted`: the address opened without a session. `page` and `staff`: the last page of this tab and whom it was drawn for. */
export type SignInMemory = { wanted?: unknown; page?: unknown; staff?: unknown };
/** `keep`: to be remembered for the step on the way (the choice of a branch ends there). */
export type SignInWay = { to: string; keep?: { staff: string; page: string } };

export async function afterSignIn(memory: SignInMemory): Promise<SignInWay> {
  if (await returnsToInvitation()) return { to: "/undangan" };
  const rc = await requestContext();
  if (rc.kind === "redirect") return { to: rc.to === "/masuk" ? "/" : rc.to };
  if (rc.kind === "blocked") return { to: "/" };
  const { context, clinics, branches, tenantWide } = rc.active;
  if (await withTenantContext(await appPool(), context, (db) => recoveryNotice(db))) return { to: "/masuk/dipulihkan" };
  // Somebody else's tab: neither their page nor the one they were on the way to.
  const other = typeof memory?.staff === "string" && memory.staff !== "" && memory.staff !== context.staffId;
  const wanted = other ? "/" : lockedPage(memory?.wanted, AREAS);
  const page = other || wanted !== "/" ? wanted : lockedPage(memory?.page, AREAS);
  const keep = page === "/" ? undefined : { staff: context.staffId, page };
  if (clinics.length > 1 && !clinics.some((c) => c.tenantId === rc.selection.tenantId)) return { to: "/saya/klinik?mulai=1", keep };
  if (!tenantWide && branches.length > 1 && !branches.some((b) => b.id === rc.selection.branchId)) return { to: "/saya/cabang?mulai=1", keep };
  return { to: page };
}
