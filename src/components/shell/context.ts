// Shell view model (NAV-3, PR-84): the active context of an authenticated account as the
// shell shows it. Pure server code without Next.js imports, so tests exercise exactly
// what the shell renders.
import type pg from "pg";
import type { Role } from "../../auth/policy";
import { type ActiveContext, activeContext, type Selection } from "../../modules/org/context/context";
import type { MenuCounts } from "./counts";
import { ROLE_LABEL } from "./nav";
import type { RoleCounts } from "./role-counts";

export type Branch = { id: string; name: string };

export type ShellContext = {
  tenantId: string; // the header's branch switcher posts the context it was drawn in (staleContext)
  staffId: string; // scopes device-local pinned/recent pages to this membership
  role: Role;
  roleLabel: string;
  name: string;
  clinic: string;
  branches: Branch[]; // branches the acting role may switch to
  activeBranchId: string | null; // null = Semua Cabang (tenant-wide roles)
  tenantWide: boolean;
  roles: Role[]; // held in this clinic, in the order of 07: the user menu lists them when there is more than one
  canSwitchRole: boolean; // Saya › Ganti Peran only with more than one role (17)
  canSwitchClinic: boolean; // Saya › Ganti Klinik only with more than one membership (17)
  counts?: { notifications: number }; // NAV-3 header count (data.ts loadShell), when read
  menuOpen?: boolean; // the sidebar as the user left it on this device (sidebar.ts); undefined when never chosen
  notOpen?: boolean; // the clinic is still being set up (tenant_lifecycle_status): patient work is refused until it is live (not-open.tsx)
  held?: "suspended" | "exit" | "closed"; // the clinic is on hold, leaving or has ended: said once above every page (not-open.tsx)
  locksAfterMs?: number; // the idle limit of this account (data.ts loadShell): the page covers itself after it (activity.tsx)
  clinicBranches?: number; // the open branches of the clinic, also those this person has no part in: with one, pages for two are not listed (nav.ts forTwoBranches)
  roleCounts?: Promise<RoleCounts>; // what waits for the other roles of this person, streamed after the page; never rejects
  staffPhotos?: Record<string, string>; // who has a photo: staff id -> file name (components/photo.tsx)
  menuCounts?: Promise<MenuCounts>; // counts beside menu items, streamed after the page (counts.ts); never rejects
  accent?: string; // the clinic's own accent (#RRGGBB), only when it differs from COLORS.tint
  logo?: string; // the clinic's logo path on this site (sign_in_looks)
  logoIcon?: string; // its square icon, for the icon rail
};

export type ShellData =
  | { kind: "ok"; context: ShellContext }
  | { kind: "redirect"; to: string }
  | { kind: "blocked" };

// Before the first opening only: a clinic on hold, leaving or closed is `held` below.
export const beforeLive = (state: string | undefined) => state === "provisioning" || state === "onboarding";
export const heldState = (state: string | undefined) => (state === "suspended" || state === "exit" || state === "closed" ? state : undefined);

export function shellFromActive(a: ActiveContext): ShellContext {
  return {
    tenantId: a.context.tenantId,
    staffId: a.context.staffId,
    role: a.context.actingRole,
    roleLabel: ROLE_LABEL[a.context.actingRole],
    name: a.staffName,
    clinic: a.clinic.name,
    branches: a.branches.map(({ id, name }) => ({ id, name })),
    activeBranchId: a.context.activeBranchId ?? null,
    tenantWide: a.tenantWide,
    roles: a.roles,
    canSwitchRole: a.roles.length > 1,
    canSwitchClinic: a.clinics.length > 1,
  };
}

export async function shellFor(app: pg.Pool, accountId: string, selection: Selection = {}): Promise<ShellData> {
  const a = await activeContext(app, accountId, selection);
  return a ? { kind: "ok", context: shellFromActive(a) } : { kind: "blocked" };
}
