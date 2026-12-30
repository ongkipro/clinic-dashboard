// Profil Pasien data (UX-29, PR-49, T-040): one request in the active context. The database decides who
// reads the patient (patient_get: 13 identity roles, tenant-bound, unknown ids audited); the module's
// role projection decides the sections. Only the open tab is read (tabs.ts): its rows, and on Persetujuan the current texts for recorders.
import "server-only";
import { withTenantContext } from "../../../../db/rls/context";
import { type RenderedContext, renderedContext } from "../../../../modules/org/context/context";
import { appPool, requestContext } from "../../../../modules/org/context/store";
import { currentTexts } from "../../../../modules/patients/consents/consents";
import { loadProfile, type Profile, PROFILE_READERS } from "../../../../modules/patients/profile";
import { guarded, loadTabs, type ProfileTab, profileTabs, type Tab, tabOf, type TabPages, type Tabs } from "./tabs";
import { type GuidingManage, guidingBcManagePlans } from "../../../../modules/commission/commission";
import { type ReadyFacts, readyFacts } from "../../../../modules/privacy/contacts/contacts";
import { controlLines } from "../../../../modules/cashier/consultation/consultation";
import { CONTROL_ROLES } from "../../jadwal/kontrol/labels";
import { type Contact, contacts } from "../../jadwal/janji";

export type Texts = Record<string, { id: string; version: number; body: string } | null>;
export type ProfileData =
  | { kind: "redirect"; to: string }
  | { kind: "forbidden" }
  | { kind: "not-found" }
  | { kind: "ok"; tz: string; freeControl: boolean; facts: ReadyFacts; promoWish: string | null; profile: Profile; contact: Contact | null; texts: Texts; branchName: string; age: number; ctx: RenderedContext; tabs: Tabs; guiding: Tab<GuidingManage>; bar: ProfileTab[]; tab: ProfileTab };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GRANTABLE = ["care_notice", "clinical_photo", "marketing_wa", "publication"] as const;

export async function loadPatientProfile(id: string, section?: string, pages?: TabPages): Promise<ProfileData> {
  const rc = await requestContext();
  if (rc.kind === "redirect") return { kind: "redirect", to: rc.to };
  if (rc.kind === "blocked" || !PROFILE_READERS.includes(rc.active.context.actingRole)) return { kind: "forbidden" };
  const c = rc.active.context;
  if (!UUID.test(id)) return { kind: "not-found" };
  // patient_get audits a not-found in the caller's chain: the transaction commits either way.
  return withTenantContext(await appPool(), c, async (db) => {
    const profile = await loadProfile(db, c.actingRole, id);
    if (!profile) return { kind: "not-found" as const };
    const bar = profileTabs(c.actingRole);
    const tab = tabOf(bar, section);
    const texts: Texts = {};
    if (profile.canRecordConsent && tab.sections.includes("persetujuan")) {
      const active = await currentTexts(db, GRANTABLE);
      for (const p of GRANTABLE) {
        const t = active.get(p);
        texts[p] = t ? { id: t.id, version: t.version, body: t.body } : null;
      }
    }
    const r = (await db.query(
      `select b.name, extract(year from age((clock_timestamp() at time zone b.timezone)::date, $2::date))::int as age from branches b where b.id = $1`,
      [profile.patient.registeredBranchId, profile.patient.birthDate],
    )).rows[0];
    // The 360° tabs (HYG-AUDIT-34) after patient_get admitted the read: each from its own reader for the roles it admits.
    // The overview also names the latest visits, and what the desk asks first: unpaid bills and the package (each only for its readers).
    const tabs = await loadTabs(
      db,
      c.actingRole,
      profile.patient.id,
      c.activeBranchId ?? null,
      tab === bar[0] ? [...tab.sections, "kunjungan", "paket-saldo", "belum-dikerjakan", "tagihan"] : tab.sections,
      tab === bar[0] ? undefined : pages,
    );
    const contact = tab.sections.includes("data-diri") ? (await contacts(db, c.actingRole, [profile.patient.id]))[profile.patient.id] : null;
    // BC Pembimbing (HYG-AUDIT-44, 0182): the manager of the active branch reads the guiding BC of each active plan and the branch's BCs.
    const guiding: Tab<GuidingManage> = tab.sections.includes("bc-pendamping")
      ? await guarded(db, "profile_guiding", () => guidingBcManagePlans(db, profile.patient.id)) : { kind: "none" };
    const promoWish = tab.sections.includes("persetujuan") || tab === bar[0] ? ((await db.query(`select patient_promo_wish($1) as at`, [profile.patient.id])).rows[0].at as Date | null) : null;
    // Kontrol Gratis is offered only while a bought service still gives one here (0258), as on Permintaan Kontrol.
    const lines = CONTROL_ROLES.includes(c.actingRole) ? await guarded(db, "profile_free_control", () => controlLines(db, profile.patient.id)) : null;
    const freeControl = lines?.kind === "ok" && lines.data.lines.some((l) => l.here && l.until >= lines.data.today);
    return { kind: "ok" as const, tz: rc.active.branches.find((b) => b.id === c.activeBranchId)?.timezone ?? "Asia/Jakarta", freeControl, facts: await readyFacts(db, profile.patient.registeredBranchId), promoWish: promoWish?.toISOString() ?? null, profile, contact, texts, branchName: (r?.name as string) ?? "Tidak diketahui", age: (r?.age as number) ?? 0, ctx: renderedContext(c), tabs, guiding, bar, tab };
  });
}
