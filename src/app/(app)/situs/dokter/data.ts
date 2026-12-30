// Persetujuan Dokter data (PR-66, UX-50, DEC-130): the doctors the acting role may see and their listing consents. The database scopes the
// consents (doctor_listing_list: owner and Admin Pusat the clinic, the facility head their active branch, a doctor their own); this mirrors
// that scope for doctors without a consent yet. Someone who is no longer an active doctor stays listed while they have a consent on record,
// so it can still be read and withdrawn (the withdrawal removes the photo). Recording: the doctor, the Owner, the facility head; Admin Pusat reads.
import "server-only";
import type { ClientBase } from "pg";
import { withTenantContext } from "../../../../db/rls/context";
import type { Role } from "../../../../auth/policy";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { consentableDoctor, listStaff } from "../../../../modules/org/staff/staff";
import { type DoctorConsentRecord, doctorListingHours, type DoctorHours, getSiteAdminView, listDoctorListingConsents } from "../../../../modules/public-site";

export const DOCTOR_CONSENT_READERS: readonly Role[] = ["owner", "admin_pusat", "facility_head", "doctor"];
export const DOCTOR_CONSENT_WRITERS: readonly Role[] = ["owner", "facility_head", "doctor"];

export type DoctorRow = {
  staffId: string; name: string; active: DoctorConsentRecord | null; history: DoctorConsentRecord[];
  isDoctor: boolean; // still an active doctor: only then a new consent can be recorded
  branchLive: boolean; // at least one of their doctor branches is in its publish window (0138 public_doctors_by_slug)
};
export type DoctorConsents = {
  doctors: DoctorRow[];
  // What still keeps consented doctors off the public site; null for a doctor, who cannot read the site settings.
  site: { exists: boolean; published: boolean; showDoctors: boolean; titlesAllowed: boolean; counsel: "current" | "renewed" | "none" } | null;
};
type Db = ClientBase;
type Actor = { role: Role; staffId: string; staffName: string; branchId: string | undefined };

export async function doctorConsentsIn(db: Db, a: Actor): Promise<DoctorConsents> {
  const consents = await listDoctorListingConsents(db);
  const row = (staffId: string, name: string, isDoctor: boolean, branchLive: boolean): DoctorRow => {
    const own = consents.filter((c) => c.staffId === staffId);
    return { staffId, name, isDoctor, branchLive, active: own.find((c) => c.state === "granted") ?? null, history: own.filter((c) => c.state === "withdrawn") };
  };
  if (a.role === "doctor") return { doctors: [row(a.staffId, a.staffName, true, true)], site: null };
  const live = new Set((await db.query<{ id: string }>(
    `select id from branches where publish_from <= now() and (publish_until is null or publish_until > now())`)).rows.map((b) => b.id));
  const view = await getSiteAdminView(db);
  return {
    doctors: (await listStaff(db)).flatMap((s) => {
      const isDoctor = consentableDoctor(s, a.role, a.branchId);
      if (!isDoctor && !consents.some((c) => c.staffId === s.staffId)) return [];
      return [row(s.staffId, s.name, isDoctor, s.roles.some((r) => r.role === "doctor" && r.branchIds.some((b) => live.has(b))))];
    }),
    site: {
      exists: !!view.site, published: view.site?.state === "published", showDoctors: !!view.site?.showDoctors, titlesAllowed: !!view.site?.doctorTitlesAllowed,
      counsel: !view.currentCounselApprovalId ? "none" : view.currentCounselApprovalId === view.site?.counselApprovalId ? "current" : "renewed",
    },
  };
}

export type DoctorPage =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | ({ kind: "ok"; ctx: RenderedContext; role: Role; self: string; canRecord: boolean } & DoctorConsents);

export async function loadDoctorConsents(): Promise<DoctorPage> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return rc;
  if (rc.kind === "blocked") return { kind: "forbidden" };
  const c = rc.active.context;
  const role = c.actingRole;
  if (!DOCTOR_CONSENT_READERS.includes(role) || !c.staffId) return { kind: "forbidden" };
  const actor = { role, staffId: c.staffId, staffName: rc.active.staffName, branchId: c.activeBranchId };
  const d = await withTenantContext(await appPool(), c, (db) => doctorConsentsIn(db, actor));
  return { kind: "ok", ctx: renderedContext(c), role, self: actor.staffId, canRecord: DOCTOR_CONSENT_WRITERS.includes(role), ...d };
}

export async function loadDoctorHours(staffId: string): Promise<DoctorHours | null> {
  const rc = await requestContext();
  if (rc.kind !== "ok") return null;
  const c = rc.active.context;
  if (!DOCTOR_CONSENT_READERS.includes(c.actingRole)) return null;
  try {
    return await withTenantContext(await appPool(), c, (db) => doctorListingHours(db, staffId));
  } catch (e) {
    const err = e as { code?: string; message?: string };
    if (err.code === "42501" || (err.message ?? "").startsWith("ERR_FORBIDDEN:")) return null;
    throw e;
  }
}
