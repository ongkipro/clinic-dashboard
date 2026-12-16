// HYG-AUDIT-104: the local presentation layer. LOCAL ONLY: scripts/demo/local.ts runs it after the HYG-DEMO-1 staging seed
// (scripts/demo/seed.ts, which this file never changes) on the dedicated loopback demo database; `pnpm demo:seed` and
// `pnpm demo:reset` never reach it. Synthetic, fictional data only (DEC-034, MIG-2): every name, number and address is invented.
//
// It writes only through the application's own writers and commands (with idempotency keys; nothing is deleted), the way the
// staging seed does, with one documented exception in billing.ts (the Q-16 placeholders, which have no writer by design).
//
// Phases (argv, in this order): `history` (needs the libfaketime clock, clock.ts: day-by-day operations from the base seed's
// day up to now, the other brands and the server billing) and `today` (works at real time too: the open queues, pending
// requests and the features the presentation walks through).
//
// Guard (refuses before any write): every database URL is loopback as pg itself parses it (a ?host= or ?hostaddr= override is
// refused), the four URLs name one database, that database carries local.ts's local-demo marker (COMMENT ON DATABASE), DEPLOY_ENV
// and the database are staging-marked with no production attestation, the base seed has run, and this layer has not.
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { TOTP_ROLES, type Role } from "../../src/auth/policy.ts";
import { createAuth, VENDOR_AUTH_BASE_PATH, type Auth, type StepUp } from "../../src/auth/server.ts";
import { APP_GROUP_ROLE, AUTH_GROUP_ROLE, EXECUTOR_GROUP_ROLE, VENDOR_GROUP_ROLE, withTenantContext, type SessionBinding } from "../../src/db/rls/context.ts";
import { openAppPool } from "../../src/db/rls/pool.ts";
import { ledgerPostingConsumer } from "../../src/modules/accounting/ledger/posting.ts";
import { decideApproval } from "../../src/modules/approvals/approvals.ts";
import { issueKasirInvoice, openKasirInvoice } from "../../src/modules/cashier/kasir/kasir.ts";
import { commercialCatalog, itemVersions, publish, type CatalogFields } from "../../src/modules/catalog/catalog.ts";
import { captureConsent, consentText } from "../../src/modules/clinical/consent/consent.ts";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints.ts";
import { addPlanItem, createPlan, openExam } from "../../src/modules/clinical/exam/exam.ts";
import { openIntake, saveIntake, sendIntake } from "../../src/modules/clinical/intake/intake.ts";
import { signRecord } from "../../src/modules/clinical/records/records.ts";
import { assignGuidingBc } from "../../src/modules/commission/commission.ts";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance.ts";
import { saveSegment, scheduleCampaign } from "../../src/modules/crm/campaigns/campaigns.ts";
import { saveCampaign } from "../../src/modules/crm/leads/leads.ts";
import { inboxList, receiveMetaWebhook, sendInboxMessage, syncTemplates, templateList } from "../../src/modules/messaging/inbox/inbox.ts";
import { inboundText } from "../../src/modules/messaging/inbox/fixtures.ts";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock.ts";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../src/modules/messaging/waba/waba.ts";
import { EXCHANGE } from "../../src/modules/messaging/waba/fixtures.ts";
import { mockWabaGraphPort } from "../../src/modules/messaging/waba/mock.ts";
import { updateProfile as updateBranchProfile } from "../../src/modules/org/branches/branches.ts";
import { assignBranch, assignRole, createMembership, resolveContext, roleSource } from "../../src/modules/org/identity.ts";
import { confirmSelection } from "../../src/modules/pharmacy/pharmacy.ts";
import {
  createMockPublicBookingOtpPort,
  getPublicBookingSlots,
  requestPublicBookingOtp,
  verifyPublicBookingOtpAndBook,
} from "../../src/modules/public-site/booking/db.ts";
import {
  approvePublicWebReview,
  getPublicWebReviewSource,
  grantDoctorListingConsent,
  publishPublicSite,
  savePublicWebField,
  saveSiteSettings,
} from "../../src/modules/public-site/index.ts";
import { book, slots } from "../../src/modules/scheduling/booking/booking.ts";
import { addLeave, setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters.ts";
import { changeSetting } from "../../src/modules/settings/settings.ts";
import { setTaxProfile } from "../../src/modules/tax/tax.ts";
import { demoApplications, setDemoApplication, submitDemoApplication, type DemoApplicationInput } from "../../src/modules/vendor/demo/demo.ts";
import { createVendorStaff } from "../../src/modules/vendor/staff/staff.ts";
import { openSession } from "../../src/modules/vendor/support/support.ts";
import { advanceTenant, approveOwnerInvite, createTenant } from "../../src/modules/vendor/tenants/tenants.ts";
import { acceptOwnerWithNewAccount } from "../../src/modules/org/staff/staff.ts";
import { walkIn } from "../../src/modules/visits/queue/queue.ts";
import { grantConsent, publishConsentText } from "../../src/modules/patients/consents/consents.ts";
import type { PhotoAngle } from "../../src/modules/clinical/media/media.ts";
import { SITE_PRIVACY_VERSION } from "../../src/app/klinikmu/_site.ts";
import { runOutboxBatch } from "../../src/workers/outbox.ts";
import { DemoClock, realClock } from "./clock.ts";
import {
  assertOutsideRepo,
  assertStagingOnly,
  DemoGuardError,
  generateDemoPassword,
  guardVerifiedPool,
  randomAdvisoryLockKey,
  readDbIdentity,
  SEED_LOCK_KEY,
  writeCredentialsFile,
  type DemoEnv,
} from "./guard.ts";
import { AuthSessionClient, demoPdf, demoPng } from "./seed.ts";
import { addExamPhoto, uploadSiteMedia } from "./images.ts";
import { totp } from "./totp.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

// Set by local.ts on the database it creates (COMMENT ON DATABASE), never by the staging tooling: a staging database reached
// through a loopback tunnel does not carry it.
export const LOCAL_DEMO_MARKER = "klinikmu-local-demo (HYG-AUDIT-104)";
export const BASE_TENANT_LEGAL_NAME = "PT Klinik Estetika Demo Nusantara";
const BASE_VENDOR_OWNER = "vendor.owner@klinik-estetika.test";
export const PUBLIC_SITE_SLUG = "klinik-estetika-nusantara";
export const TZ = "Asia/Jakarta";

// The vendor roles the base seed's two accounts leave without a login of their own (each role's Konsol Vendor menu differs).
export const EXTRA_VENDOR_LOGINS = [
  { label: "vendor_support", role: "support", email: "vendor.support@klinik-estetika.test", name: "Tim Dukungan Staging" },
  { label: "vendor_finance", role: "vendor_finance", email: "vendor.finance@klinik-estetika.test", name: "Tim Keuangan Vendor Staging" },
  { label: "vendor_auditor", role: "vendor_auditor", email: "vendor.auditor@klinik-estetika.test", name: "Auditor Vendor Staging" },
] as const;
export const VENDOR_LOGIN_LABELS = ["platform_owner", "vendor_onboarding", ...EXTRA_VENDOR_LOGINS.map((v) => v.label)] as const;

// The base seed's clinic constants (scripts/demo/seed.ts keeps them private; restated here, not changed there).
export const LEVEL2_ROLES = new Set<Role>(["owner", "admin_pusat", "finance", "central_cs", "marketing", "purchasing", "auditor"]);
export const CLINICAL_GO_LIVE_OBLIGATIONS = [
  "clinical_authority_matrix",
  "sop_downtime",
  "sop_incident",
  "sop_waste",
  "appointment_responsible_person",
  "appointment_pharmacist",
] as const;
export const OWNER_OPERATIONS_OBLIGATIONS = new Set<string>(["sop_downtime", "sop_incident"]);

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"]);

export type PresentationGuardCode = "NOT_LOOPBACK" | "NOT_ONE_DATABASE" | "NOT_LOCAL_DEMO" | "BASE_NOT_SEEDED" | "ALREADY_APPLIED" | "BUSY";
export class PresentationGuardError extends Error {
  readonly code: PresentationGuardCode;
  constructor(code: PresentationGuardCode, message: string) {
    super(message);
    this.code = code;
    this.name = "PresentationGuardError";
  }
}

// N1: the host pg connects to, from pg's own parser (node-postgres resolves pg-connection-string; nothing new is installed).
const pgParse = (createRequire(createRequire(import.meta.url).resolve("pg")))("pg-connection-string").parse as (
  url: string,
) => { host?: string | null; hostaddr?: string; port?: string | null; database?: string | null };

export function loopbackTarget(url: string, label: string): { host: string; port: string; database: string } {
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    throw new PresentationGuardError("NOT_LOOPBACK", `REFUSED: ${label} is not a postgres:// URL`);
  }
  for (const k of params.keys()) {
    if (/^host(addr)?$/i.test(k)) throw new PresentationGuardError("NOT_LOOPBACK", `REFUSED: ${label} overrides its host with ?${k}=`);
  }
  const c = pgParse(url);
  const host = (c.host ?? "").replace(/^\[|\]$/g, "");
  if (c.hostaddr || !LOOPBACK.has(host)) {
    throw new PresentationGuardError("NOT_LOOPBACK", `REFUSED: ${label} must reach a loopback PostgreSQL (host ${JSON.stringify(host)})`);
  }
  return { host, port: c.port || "5432", database: c.database ?? "" };
}

export type GuardTarget = { urls: Record<string, string>; demoDb: string; env: DemoEnv };

// Pure URL checks (no connection): loopback as pg parses it, one database for all four URLs, the configured demo database.
export function assertPresentationUrls(t: GuardTarget): void {
  const targets = Object.entries(t.urls).map(([label, url]) => loopbackTarget(url, label));
  const one = new Set(targets.map((x) => `${x.port}/${x.database}`));
  if (one.size !== 1 || targets[0]?.database !== t.demoDb) {
    throw new PresentationGuardError("NOT_ONE_DATABASE", `REFUSED: every URL must name the demo database ${JSON.stringify(t.demoDb)} on one server`);
  }
}

// Database checks on the leader connection (run again under the run's lock before any write).
export async function assertPresentationDatabase(db: pg.ClientBase, t: GuardTarget): Promise<void> {
  const id = (
    await db.query<{ name: string; marker: string | null }>(
      `select current_database() as name, shobj_description((select oid from pg_database where datname = current_database()), 'pg_database') as marker`,
    )
  ).rows[0];
  if (id.name !== t.demoDb || id.marker !== LOCAL_DEMO_MARKER) {
    throw new PresentationGuardError("NOT_LOCAL_DEMO", `REFUSED: ${id.name} is not the local demo database local.ts created`);
  }
  await assertStagingOnly(db, t.env);
  const base = (
    await db.query<{ tenant: number; vendor: number; layer: number }>(
      `select (select count(*)::int from public.tenants where legal_name = $1) as tenant,
              (select count(*)::int from public.auth_user where email = $2) as vendor,
              (select count(*)::int from public.auth_user where email = $3) as layer`,
      [BASE_TENANT_LEGAL_NAME, BASE_VENDOR_OWNER, EXTRA_VENDOR_LOGINS[0].email],
    )
  ).rows[0];
  if (base.tenant !== 1 || base.vendor !== 1) {
    throw new PresentationGuardError("BASE_NOT_SEEDED", "REFUSED: run the staging demo seed (scripts/demo/seed.ts) first");
  }
  if (base.layer !== 0) throw new PresentationGuardError("ALREADY_APPLIED", "REFUSED: the presentation layer already ran; seed again from scratch");
}

// ---------------------------------------------------------------------------------------------------------------------------
// Context: the base seed's tenant, staff, catalog and patients, read back by their stable codes; sessions minted on demand.

export type Actor = {
  tenantId: string;
  role: Role;
  email: string;
  displayName: string;
  accountId: string;
  staffId: string;
  branch?: string;
  branches: string[];
  password: string | null;
  totpSecret: string | null;
  ip: string;
  client?: AuthSessionClient;
};
export type CatalogEntry = { itemId: string; versionId: string; price: number; name: string };
export type Branch = { id: string; code: string; name: string };
export type Tenant = {
  id: string;
  legalName: string;
  brand: string;
  branches: Branch[];
  actors: Partial<Record<Role, Actor>>;
  services: Map<string, CatalogEntry>;
  products: Map<string, CatalogEntry>;
  packages: Map<string, CatalogEntry>;
  patients: string[];
};
export type VendorCall = { token: string; ip: string; sessionId?: string };
export type CredentialRecord = {
  role: string;
  email: string;
  displayName: string;
  password: string;
  totpSecret: string | null;
  totpUri: string | null;
  branches: string[];
  tenant?: string;
};
type CredentialsFile = { accounts: CredentialRecord[] } & Record<string, unknown>;

export type Ctx = {
  ownerPool: pg.Pool;
  appPool: pg.Pool;
  authPool: pg.Pool;
  vendorPool: pg.Pool;
  // The worker login (clinic_executor), for the server jobs the history runs (billing issuance, Advice, reminders); null at real time.
  executorPool: pg.Pool | null;
  appAuth: Auth;
  vendorAuth: Auth;
  opts: PresentationOptions;
  vendorIp: string;
  clock: DemoClock | null;
  main: Tenant;
  brands: Tenant[];
  credentials: CredentialsFile;
  key: () => string;
  as: <R>(actor: Actor, fn: (db: pg.PoolClient) => Promise<R>, o?: { branchId?: string; session?: SessionBinding }) => Promise<R>;
  vendor: (label: (typeof VENDOR_LOGIN_LABELS)[number]) => Promise<VendorCall>;
  stepUp: (actor: Actor) => Promise<{ binding: SessionBinding; stepUp: StepUp }>;
  tick: (seconds: number) => void;
  wait: (seconds: number) => Promise<void>;
  log: (msg: string) => void;
};

export type PresentationOptions = {
  ownerDatabaseUrl: string;
  appDatabaseUrl: string;
  authDatabaseUrl: string;
  vendorDatabaseUrl: string;
  // The worker login (clinic_executor): the server billing jobs of the history phase.
  executorDatabaseUrl?: string;
  demoDb: string;
  credentialsFile: string;
  appUrl: string;
  vendorUrl: string;
  authSecret: string;
  vendorAllowlistCidr: string;
  publicBookingHmacSecret?: string;
  phases: ("history" | "today")[];
  clockFile?: string;
  env?: DemoEnv;
  repoRoot?: string;
  quiet?: boolean;
};

function secretFromOtpAuthUri(uri: string): string {
  const secret = new URL(uri).searchParams.get("secret");
  if (!secret) throw new Error("presentation layer: the TOTP enrolment returned no secret");
  return secret;
}

// Sign-in through the Better Auth handler (production rate limits on): password, then the TOTP challenge when enrolled.
export async function signIn(auth: Auth, baseUrl: string, basePath: string, email: string, password: string, totpSecret: string | null, ip: string) {
  const client = new AuthSessionClient(auth, baseUrl, basePath, ip);
  const res = await client.post("/sign-in/email", { email, password });
  if (res.status !== 200) throw new Error(`presentation layer: sign-in failed for ${email} (HTTP ${res.status})`);
  if (res.json.twoFactorRedirect) {
    if (!totpSecret) throw new Error(`presentation layer: ${email} needs a TOTP code and has no secret`);
    const v = await client.post("/two-factor/verify-totp", { code: totp(totpSecret) });
    if (v.status !== 200) throw new Error(`presentation layer: TOTP verification failed for ${email} (HTTP ${v.status})`);
  }
  return client;
}

export async function enrollTotp(auth: Auth, baseUrl: string, basePath: string, email: string, password: string, ip: string) {
  const client = await signIn(auth, baseUrl, basePath, email, password, null, ip);
  const en = await client.post("/two-factor/enable", { password });
  if (en.status !== 200) throw new Error(`presentation layer: 2FA enable failed for ${email} (HTTP ${en.status})`);
  const totpUri = String(en.json.totpURI ?? "");
  const totpSecret = secretFromOtpAuthUri(totpUri);
  const v = await client.post("/two-factor/verify-totp", { code: totp(totpSecret) });
  if (v.status !== 200) throw new Error(`presentation layer: 2FA verify failed for ${email} (HTTP ${v.status})`);
  return { client, totpSecret, totpUri };
}

async function loadTenant(ctx: Pick<Ctx, "ownerPool" | "credentials">, legalName: string, brand: string): Promise<Tenant> {
  const t = (await ctx.ownerPool.query<{ id: string }>(`select id from public.tenants where legal_name = $1`, [legalName])).rows[0];
  if (!t) throw new Error(`presentation layer: no tenant ${legalName}`);
  const branches = (
    await ctx.ownerPool.query<Branch>(`select id, code, name from public.branches where tenant_id = $1 order by created_at, code`, [t.id])
  ).rows;
  const staff = (
    await ctx.ownerPool.query<{ staff_id: string; account_id: string; email: string; display_name: string; role: Role; branches: string[] }>(
      `select s.id as staff_id, m.account_id, u.email, s.display_name, r.role,
              coalesce(array_agg(sb.branch_id::text order by sb.created_at) filter (where sb.branch_id is not null), '{}') as branches
         from public.staff s
         join public.memberships m on m.id = s.membership_id and m.tenant_id = s.tenant_id
         join public.auth_user u on u.id = m.account_id
         join public.staff_roles r on r.tenant_id = s.tenant_id and r.staff_id = s.id
         left join public.staff_branches sb on sb.tenant_id = s.tenant_id and sb.staff_role_id = r.id
        where s.tenant_id = $1
        group by s.id, m.account_id, u.email, s.display_name, r.role, s.created_at
        order by s.created_at`,
      [t.id],
    )
  ).rows;
  const byEmail = new Map(ctx.credentials.accounts.map((a) => [a.email, a]));
  const actors: Partial<Record<Role, Actor>> = {};
  let ip = 60;
  for (const s of staff) {
    const cred = byEmail.get(s.email);
    actors[s.role] ??= {
      tenantId: t.id,
      role: s.role,
      email: s.email,
      displayName: s.display_name,
      accountId: s.account_id,
      staffId: s.staff_id,
      branch: s.branches[0],
      branches: s.branches,
      password: cred?.password ?? null,
      totpSecret: cred?.totpSecret ?? null,
      ip: `203.0.113.${ip++}`,
    };
  }
  const owner = actors.owner;
  if (!owner) throw new Error(`presentation layer: tenant ${legalName} has no owner`);
  const catalog = await withTenantContext(
    // A read through the owner's own tenant context (RLS), like Katalog.
    (ctx as Ctx).appPool,
    await resolveContext((ctx as Ctx).appPool, owner.accountId, { tenantId: t.id, actingRole: "owner" }),
    (db) => commercialCatalog(db),
  );
  const pick = (kind: string) =>
    new Map(catalog.filter((c) => c.kind === kind).map((c) => [c.code, { itemId: c.itemId, versionId: c.versionId, price: c.normalPrice, name: c.name }]));
  const patients = (await ctx.ownerPool.query<{ id: string }>(`select id from public.patients where tenant_id = $1 order by mrn`, [t.id])).rows.map(
    (r) => r.id,
  );
  return { id: t.id, legalName, brand, branches, actors, services: pick("service"), products: pick("product"), packages: pick("package"), patients };
}

export const actorOf = (t: Tenant, role: Role): Actor => {
  const a = t.actors[role];
  if (!a) throw new Error(`presentation layer: ${t.brand} has no ${role}`);
  return a;
};

// ---------------------------------------------------------------------------------------------------------------------------
// Shared steps (also used by history.ts and brands.ts).

export async function republishService(ctx: Ctx, t: Tenant, code: string, change: Partial<CatalogFields>, reason: string): Promise<CatalogEntry> {
  const OWN = actorOf(t, "owner");
  const entry = t.services.get(code) ?? t.products.get(code);
  if (!entry) throw new Error(`presentation layer: no catalog item ${code}`);
  const cur = (await ctx.as(OWN, (db) => itemVersions(db, entry.itemId))).find((v) => v.id === entry.versionId);
  if (!cur) throw new Error(`presentation layer: no active version of ${code}`);
  const kind = t.services.has(code) ? "service" : "product";
  // Every non-master field restated (catalog_publish carries only the service-master keys forward).
  const fields: CatalogFields = {
    name: cur.name,
    tax_category: cur.taxCategory as CatalogFields["tax_category"],
    tax_basis: cur.taxBasis,
    normal_price: cur.normalPrice,
    control_count: cur.controlCount,
    control_validity_days: cur.controlValidityDays,
    booking_dp_enabled: cur.bookingDpEnabled,
    booking_dp_amount: cur.bookingDpAmount,
    min_dp_pct: cur.minDpPct,
    installments_allowed: cur.installmentsAllowed,
    validity_days: cur.validityDays,
    material_formula: cur.materialFormula,
    commission_scope: cur.commissionScope,
    indications: cur.indications,
    contraindications: cur.contraindications,
    consent_template: cur.consentTemplate,
    delegation: cur.delegation,
    ...change,
  };
  // By the item's id: catalog_publish with a kind and a code makes a new item (and refuses a code already used).
  const pub = await ctx.as(OWN, (db) => publish(db, { itemId: entry.itemId }, fields, reason));
  if (pub.approvalId) await ctx.as(actorOf(t, "facility_head"), (db) => decideApproval(db, pub.approvalId!, true, "Disetujui untuk demo lokal"));
  if (pub.materialsApprovalId) {
    await ctx.as(actorOf(t, "pharmacist"), (db) => decideApproval(db, pub.materialsApprovalId!, true, "Formula bahan disetujui"));
  }
  const next = { ...entry, versionId: pub.versionId, price: fields.normal_price };
  (kind === "service" ? t.services : t.products).set(code, next);
  return next;
}

export async function uploadAndApproveCompliance(ctx: Ctx, t: Tenant, uploader: Actor, obligationKey: string, documentDate: string, branchId?: string) {
  const uploaded = await ctx.as(
    uploader,
    (db) =>
      uploadEvidence(db, {
        obligationKey,
        fileName: `${obligationKey}-demo.pdf`,
        content: demoPdf(`Kepatuhan Sintetis: ${obligationKey} (${t.id.slice(0, 8)})`),
        expertName: "Konsultan Kepatuhan Sintetis",
        documentDate,
      }),
    { branchId },
  );
  await ctx.as(actorOf(t, "owner"), async (db) => {
    const itemId = (await db.query<{ item_id: string }>(`select item_id from evidence_files where id = $1`, [uploaded.fileId])).rows[0].item_id;
    await decideEvidence(db, itemId, uploaded.fileId, "approved");
  });
}

// Full clinical start of a visit through the writers: walk-in (or an arrived booking's visit), intake by the BC, exam and plan by
// the doctor, the record signed with a fresh step-up, and the patient's consent.
export async function clinicalVisit(
  ctx: Ctx,
  t: Tenant,
  v: {
    visitId?: string;
    patientId: string;
    branchId: string;
    versions: string[];
    complaint: string;
    sign?: boolean;
    consent?: boolean;
    assignBc?: boolean;
    photos?: PhotoAngle[];
    intakeSent?: boolean;
  },
): Promise<{ visitId: string; examId: string | null; planId: string | null; planItemIds: string[] }> {
  const FO = actorOf(t, "fo_cashier");
  const BC = actorOf(t, "bc");
  const DOC = actorOf(t, "doctor");
  const o = { branchId: v.branchId };
  const visitId = v.visitId ?? (await ctx.as(FO, (db) => walkIn(db, ctx.key(), v.patientId, v.branchId), o)).visitId;
  if (!v.intakeSent) {
    const { intakeId } = await ctx.as(BC, (db) => openIntake(db, ctx.key(), visitId), o);
    await ctx.as(
      BC,
      (db) =>
        saveIntake(db, ctx.key(), intakeId, {
          complaint: v.complaint,
          facts: [{ kind: "allergy", value: "Tidak ada riwayat alergi obat" }],
          observation: { chips: ["kombinasi"], note: "Kondisi kulit stabil, sintetis demo" },
        }),
      o,
    );
    await ctx.as(BC, (db) => sendIntake(db, ctx.key(), intakeId), o);
  }
  if (v.versions.length === 0) return { visitId, examId: null, planId: null, planItemIds: [] };
  ctx.tick(120);
  const { examId } = await ctx.as(DOC, (db) => openExam(db, ctx.key(), visitId), o);
  const { planId } = await ctx.as(DOC, (db) => createPlan(db, ctx.key(), examId, "Rencana Perawatan Demo", "Evaluasi kulit sintetis"), o);
  const planItemIds: string[] = [];
  for (const ver of v.versions) {
    planItemIds.push((await ctx.as(DOC, (db) => addPlanItem(db, ctx.key(), examId, planId, { stage: 1, catalog_version_id: ver, qty: 1 }), o)).itemId);
  }
  if (v.assignBc) await ctx.as(BC, (db) => assignGuidingBc(db, ctx.key(), planId, BC.staffId, "BC pendamping utama"), o);
  // Examination photos (synthetic WebP) on the draft examination, under the patient's clinical-photo consent.
  if (v.photos?.length) await photoConsent(ctx, t, v.patientId, v.branchId);
  for (const angle of v.photos ?? []) {
    await ctx.as(DOC, (db) => addExamPhoto(db, ctx.key(), { visitId, examId, angle, label: `${visitId}:${angle}` }), o);
  }
  if (v.sign !== false) {
    const fresh = await ctx.stepUp(DOC);
    await ctx.as(DOC, (db) => signRecord(db, ctx.key(), examId, fresh.stepUp), { ...o, session: fresh.binding });
  }
  if (v.consent !== false) {
    const ct = await ctx.as(DOC, (db) => consentText(db, visitId, planId), o);
    await ctx.as(
      DOC,
      (db) => captureConsent(db, ctx.key(), { visitId, planId, signer: "patient", expectedHash: ct.content_hash, signature: demoPng() }),
      o,
    );
  }
  ctx.tick(120);
  return { visitId, examId, planId, planItemIds };
}

// The clinical-photo consent (UU PDP; PR-10): the text published once per tenant by the owner, granted in person at the front desk.
const photoTexts = new Map<string, string>();
const photoGrants = new Set<string>();
async function photoConsent(ctx: Ctx, t: Tenant, patientId: string, branchId: string): Promise<void> {
  if (photoGrants.has(patientId)) return;
  let textId = photoTexts.get(t.id);
  if (!textId) {
    const text = await ctx.as(actorOf(t, "owner"), (db) =>
      publishConsentText(db, {
        purpose: "clinical_photo",
        body: "Saya mengizinkan klinik mengambil foto kondisi kulit untuk rekam medis dan evaluasi perawatan. Foto tidak dipublikasikan.",
      }),
    );
    textId = text.id;
    photoTexts.set(t.id, textId);
  }
  const granted = await ctx.as(actorOf(t, "fo_cashier"), (db) => grantConsent(db, ctx.key(), { patientId, purpose: "clinical_photo", textId, channel: "in_person" }), {
    branchId,
  });
  if (!granted.ok) throw new Error(`presentation layer: clinical photo consent refused: ${JSON.stringify(granted)}`);
  photoGrants.add(patientId);
}

// Drains the ledger posting consumer (the base seed's step 14), so the books stay reconciled after every day.
export async function drainLedger(ctx: Ctx): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const [batch] = await runOutboxBatch(ctx.appPool, [ledgerPostingConsumer], { worker: "hyg-demo-presentation", limit: 500, leaseSeconds: 30 });
    if (batch.failed > 0) throw new Error(`presentation layer: ${batch.failed} ledger posting event(s) failed`);
    if (batch.done + batch.skipped + batch.failed === 0) return;
  }
  throw new Error("presentation layer: the ledger outbox did not drain");
}

// Staff account for a tenant, the way the base seed makes one (Better Auth account, membership, role, branches; TOTP for the
// roles that need it). `store` puts its login in the credentials file.
export async function createStaff(
  ctx: Ctx,
  t: Tenant,
  s: { role: Role; email: string; displayName: string; branches: string[]; store: boolean; ip: string },
): Promise<Actor> {
  const password = generateDemoPassword(s.email);
  const user = await ctx.appAuth.createStaffAccount({ email: s.email, name: s.displayName, password });
  const { staffId } = await createMembership(ctx.ownerPool, { tenantId: t.id, accountId: user.id, displayName: s.displayName });
  const c = await ctx.ownerPool.connect();
  try {
    const rid = await assignRole(c, { tenantId: t.id, staffId, role: s.role });
    if (!LEVEL2_ROLES.has(s.role)) for (const b of s.branches) await assignBranch(c, { tenantId: t.id, staffRoleId: rid, branchId: b });
  } finally {
    c.release();
  }
  let totpSecret: string | null = null;
  let totpUri: string | null = null;
  let client: AuthSessionClient | undefined;
  if (TOTP_ROLES.has(s.role)) {
    const en = await enrollTotp(ctx.appAuth, ctx.opts.appUrl, "/api/auth", s.email, password, s.ip);
    totpSecret = en.totpSecret;
    totpUri = en.totpUri;
    client = en.client;
    await ctx.wait(11);
  }
  if (s.store) {
    ctx.credentials.accounts.push({
      role: s.role,
      email: s.email,
      displayName: s.displayName,
      password,
      totpSecret,
      totpUri,
      branches: LEVEL2_ROLES.has(s.role) ? ["*"] : s.branches,
      tenant: t.brand,
    });
  }
  const a: Actor = {
    tenantId: t.id,
    role: s.role,
    email: s.email,
    displayName: s.displayName,
    accountId: user.id,
    staffId,
    branch: LEVEL2_ROLES.has(s.role) ? undefined : s.branches[0],
    branches: LEVEL2_ROLES.has(s.role) ? [] : s.branches,
    password,
    totpSecret,
    ip: s.ip,
    client,
  };
  t.actors[s.role] ??= a;
  return a;
}

export function ymdIn(d: Date, tz = TZ): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export function mondayOfWeek(ymd: string): string {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return addDays(ymd, dow === 0 ? -6 : 1 - dow);
}
// A wall-clock time of a WIB day.
export const atWib = (ymd: string, hhmm: string) => new Date(`${ymd}T${hhmm}:00+07:00`);

// ---------------------------------------------------------------------------------------------------------------------------
// The `today` phase: what the presentation walks through, all created at the run's time.

// Branch rosters from `fromYmd` for the weeks at the given day offsets (each week written before it starts: shift_past). By
// default the base clinic's split: Kemang 08:00-14:30 (also its front office, BC and manager: Jadwal Saya), Menteng 15:00-20:30.
export type RosterWindow = { branchId: string; starts: string; ends: string; staffIds: string[] };
export async function rosterWeeks(ctx: Ctx, t: Tenant, fromYmd: string, weeks: number[], windows?: RosterWindow[]): Promise<void> {
  const by = (r: Role) => actorOf(t, r).staffId;
  const [b1, b2] = t.branches;
  const plan: RosterWindow[] = windows ?? [
    { branchId: b1.id, starts: "08:00", ends: "14:30", staffIds: [by("doctor"), by("nurse"), by("therapist"), by("fo_cashier"), by("bc"), by("manager")] },
    ...(b2 ? [{ branchId: b2.id, starts: "15:00", ends: "20:30", staffIds: [by("doctor"), by("nurse"), by("therapist")] }] : []),
  ];
  for (const w of plan) {
    for (const off of weeks) {
      const weekStart = addDays(mondayOfWeek(fromYmd), off);
      const rows: ShiftRow[] = [];
      for (let d = 0; d < 7; d++) {
        const date = addDays(weekStart, d);
        if (date < fromYmd) continue;
        for (const staffId of w.staffIds) rows.push({ staffId, date, starts: w.starts, ends: w.ends, kind: "work" });
      }
      if (rows.length) await ctx.as(actorOf(t, "manager"), (db) => setWeek(db, w.branchId, weekStart, w.staffIds, rows), { branchId: w.branchId });
    }
  }
}

// The vendor roles without a login of their own after the base seed (support, finance, auditor), made by the Platform Owner the
// way the onboarding one was (createVendorStaff, TOTP enrolled). Idempotent: logins that exist are left alone.
export async function ensureVendorLogins(ctx: Ctx): Promise<void> {
  const missing = [];
  for (const v of EXTRA_VENDOR_LOGINS) {
    const n = (await ctx.authPool.query<{ n: number }>(`select count(*)::int as n from public.auth_user where email = $1`, [v.email])).rows[0].n;
    if (n === 0) missing.push(v);
  }
  if (missing.length === 0) return;
  const poSession = await ctx.vendor("platform_owner");
  const mfaAt = (await ctx.authPool.query<{ t: Date | null }>(`select second_factor_at as t from public.auth_session where id = $1`, [poSession.sessionId])).rows[0]?.t;
  if (!mfaAt) throw new Error("presentation layer: platform owner session has no verified second factor");
  const poAccount = (await ctx.authPool.query<{ id: string }>(`select id from public.auth_user where email = $1`, [BASE_VENDOR_OWNER])).rows[0].id;
  for (const v of missing) {
    const password = generateDemoPassword(v.email);
    const user = await ctx.vendorAuth.createStaffAccount({ email: v.email, name: v.name, password });
    const op = await ctx.ownerPool.connect();
    try {
      await createVendorStaff(op, { accountId: poAccount, ip: ctx.vendorIp, mfaAt }, user.id, v.name, [v.role]);
    } finally {
      op.release();
    }
    await ctx.wait(11); // Better Auth: three requests per path and address per 10 s (one vendor address)
    const en = await enrollTotp(ctx.vendorAuth, ctx.opts.vendorUrl, VENDOR_AUTH_BASE_PATH, v.email, password, ctx.vendorIp);
    ctx.credentials.accounts.push({ role: v.label, email: v.email, displayName: v.name, password, totpSecret: en.totpSecret, totpUri: en.totpUri, branches: ["*"] });
  }
  ctx.log("vendor logins");
}

function demoApplicant(name: string, role: string, clinic: string, city: string, branches: string, whatsapp: string, system: string): DemoApplicationInput {
  const email = `${clinic.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "")}@calon-klien.test`;
  const notes = "Ingin melihat alur kasir, paket dan rekam medis untuk klinik kami.";
  return { name, role, clinic, city, branches, whatsapp, email, system, notes, consent: true };
}

export async function submitApplication(ctx: Ctx, input: DemoApplicationInput, ipOctet: number, states: string[]): Promise<string> {
  const submitted = await submitDemoApplication(ctx.appPool, input, `198.51.100.${ipOctet}`, SITE_PRIVACY_VERSION, {
    BETTER_AUTH_SECRET: ctx.opts.authSecret,
    PUBLIC_BOOKING_HMAC_SECRET: ctx.opts.publicBookingHmacSecret,
  });
  if (!submitted.ok) throw new Error(`presentation layer: submitDemoApplication refused: ${JSON.stringify(submitted)}`);
  const listed = await demoApplications(ctx.vendorPool, await ctx.vendor("platform_owner"), null);
  if (!listed.ok) throw new Error(`presentation layer: demoApplications refused: ${listed.code}`);
  const row = listed.data.rows.find((r) => r.clinic_name === input.clinic);
  if (!row) throw new Error(`presentation layer: application for ${input.clinic} not listed`);
  let from = "baru";
  for (const to of states) {
    const moved = await setDemoApplication(ctx.vendorPool, await ctx.vendor("platform_owner"), row.id, to, from, `Tindak lanjut sintetis: ${to}`);
    if (!moved.ok) throw new Error(`presentation layer: setDemoApplication(${to}) refused: ${moved.code}`);
    from = to;
  }
  return row.id;
}

export type TodaySummary = {
  vendorLogins: number;
  openVisits: number;
  bookings: number;
  onlineBookings: number;
  demoApplications: number;
  waNumbers: number;
  chats: number;
  prospectTenantId: string;
  supportSessionId: string;
};

async function applyToday(ctx: Ctx, applicationIp: { next: number }): Promise<TodaySummary> {
  const t = ctx.main;
  const [b1, b2] = t.branches;
  const OWN = actorOf(t, "owner");
  const FO = actorOf(t, "fo_cashier");
  const BC = actorOf(t, "bc");
  const MGR = actorOf(t, "manager");
  const MKT = actorOf(t, "marketing");
  const FH = actorOf(t, "facility_head");
  const DOC = actorOf(t, "doctor");
  const THR = actorOf(t, "therapist");
  const today = ymdIn(new Date());
  const svc = (code: string) => {
    const s = t.services.get(code);
    if (!s) throw new Error(`presentation layer: no service ${code}`);
    return s;
  };

  // 1. The remaining vendor roles' own logins (made on the history's first day when it ran).
  await ensureVendorLogins(ctx);

  // 2. Rosters (this week and the next two) and a day of annual leave, before the bookings below can land on it.
  await rosterWeeks(ctx, t, today, [0, 7, 14]);
  //    The day: the first from the day after tomorrow on without a live booking of the therapist there (leave_add refuses one,
  //    and the history's bookings made ahead can hold the nearer days).
  if (b2) {
    let leaveDay: string | null = null;
    for (let d = 2; d <= 9 && !leaveDay; d++) {
      const day = addDays(today, d);
      const { n } = (
        await ctx.ownerPool.query<{ n: number }>(
          `select count(*)::int as n from public.appointments ap join public.branches b on b.tenant_id = ap.tenant_id and b.id = ap.branch_id
            where ap.tenant_id = $1 and ap.branch_id = $2 and ap.performer_staff_id = $3 and public.appointment_live(ap)
              and ap.ends_at > clock_timestamp() and (ap.starts_at at time zone b.timezone)::date = $4::date`,
          [t.id, b2.id, THR.staffId, day],
        )
      ).rows[0];
      if (n === 0) leaveDay = day;
    }
    if (!leaveDay) throw new Error("presentation layer: the therapist has a booking at the second branch on each of the next days; no leave day");
    const day = leaveDay;
    await ctx.as(MGR, (db) => addLeave(db, { branchId: b2.id, staffId: THR.staffId, kind: "leave", from: day, to: day, reason: "Cuti tahunan" }), { branchId: b2.id });
  }

  // 3. Settings: a presentation pauses longer than the 15-minute default (SET-35's upper bound; the FO/Kasir 120 s lock is fixed,
  //    IAM-7); the clinic's tax profile (not PKP) and the payment methods confirmed on their defaults (SET-14).
  await ctx.as(OWN, (db) => changeSetting(db, { key: "SET-35", branchId: null, value: { batas_sesi: 60 } as never, reason: "Sesi demo presentasi: batas 60 menit" }));
  await ctx.as(OWN, (db) => setTaxProfile(db, ctx.key(), { isPkp: false, npwp: "9999000056781234", reason: "Profil pajak klinik demo: bukan PKP" }));
  await ctx.as(OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, restore: true, reason: "Konfirmasi metode bayar klinik demo" }));

  // 4. Today's open queues: waiting for the doctor (Antrean Dokter), paid and consented (Ruang Saya, Siapkan), selection confirmed
  //    without a bill (Kasir), and an issued bill not paid yet (Tagihan Terbuka).
  const p = (i: number) => t.patients[i % t.patients.length];
  const facial = svc("SVC-FAC-GLOW");
  const hydra = svc("SVC-FAC-HYDRA");
  const peel = svc("SVC-PEEL-BRIGHT");
  await clinicalVisit(ctx, t, { patientId: p(23), branchId: b1.id, versions: [], complaint: "Konsultasi kemerahan ringan dan rencana laser" });
  const ruang = await clinicalVisit(ctx, t, { patientId: p(24), branchId: b1.id, versions: [facial.versionId], complaint: "Facial Glow hari ini", assignBc: true, photos: ["depan", "samping"] });
  await ctx.as(BC, (db) => confirmSelection(db, ctx.key(), ruang.visitId, { items: [{ planItemId: ruang.planItemIds[0] }], guidingBcId: BC.staffId, closingBcId: BC.staffId }), {
    branchId: b1.id,
  });
  const invR = await ctx.as(FO, (db) => openKasirInvoice(db, ctx.key(), { patientId: p(24), visitId: ruang.visitId }), { branchId: b1.id });
  const issR = await ctx.as(FO, (db) => issueKasirInvoice(db, ctx.key(), invR.invoiceId, [{ itemId: facial.itemId, quantity: 1 }]), { branchId: b1.id });
  const { receivePayment } = await import("../../src/modules/cashier/kasir/kasir.ts");
  await ctx.as(FO, (db) => receivePayment(db, ctx.key(), invR.invoiceId, [{ method: "cash", amount: issR.total, cashTendered: issR.total }]), { branchId: b1.id });
  const kasir = await clinicalVisit(ctx, t, { patientId: p(16), branchId: b1.id, versions: [peel.versionId], complaint: "Kulit kusam dan tekstur tidak rata", assignBc: true });
  await ctx.as(BC, (db) => confirmSelection(db, ctx.key(), kasir.visitId, { items: [{ planItemId: kasir.planItemIds[0] }], guidingBcId: BC.staffId, closingBcId: BC.staffId }), {
    branchId: b1.id,
  });
  const unpaid = await clinicalVisit(ctx, t, { patientId: p(17), branchId: b1.id, versions: [hydra.versionId], complaint: "Komedo di area hidung dan dagu" });
  await ctx.as(BC, (db) => confirmSelection(db, ctx.key(), unpaid.visitId, { items: [{ planItemId: unpaid.planItemIds[0] }] }), { branchId: b1.id });
  const invU = await ctx.as(FO, (db) => openKasirInvoice(db, ctx.key(), { patientId: p(17), visitId: unpaid.visitId }), { branchId: b1.id });
  await ctx.as(FO, (db) => issueKasirInvoice(db, ctx.key(), invU.invoiceId, [{ itemId: hydra.itemId, quantity: 1 }]), { branchId: b1.id });
  ctx.log("open queues");

  // 5. A service complaint the front office logged on the latest closed visit (Keluhan for the front office and the manager).
  const lastClosed = (
    await ctx.ownerPool.query<{ id: string; patient_id: string }>(
      `select id, patient_id from public.visits where tenant_id = $1 and branch_id = $2 and closed_at is not null order by closed_at desc limit 1`,
      [t.id, b1.id],
    )
  ).rows[0];
  if (lastClosed) {
    await ctx.as(FO, (db) =>
      flagComplaint(db, ctx.key(), {
        patientId: lastClosed.patient_id,
        kind: "layanan",
        source: "staff_flag",
        category: "waktu_tunggu",
        visitId: lastClosed.id,
        summary: "Pasien menunggu 40 menit sebelum dipanggil ke ruang tindakan",
      }),
    );
  }

  // 6. Bookings for the rest of today and about two a day for the coming week (the doctor keeps laser and injections).
  let bookings = 0;
  const bookNext = async (b: Branch, patientId: string, versionId: string, date: string, channel: "whatsapp" | "phone" | "staff") => {
    const avail = await ctx.as(FO, (db) => slots(db, { branchId: b.id, versionId, date, staffId: null }), { branchId: b.id });
    if (avail.length === 0) return;
    const chosen = avail[Math.min(avail.length - 1, bookings % avail.length)];
    await ctx.as(FO, (db) => book(db, ctx.key(), { branchId: b.id, patientId, versionId, startsAt: chosen.startsAt, staffId: chosen.staffId, channel, hold: false }), {
      branchId: b.id,
    });
    bookings++;
  };
  await bookNext(b1, p(18), facial.versionId, today, "whatsapp");
  await bookNext(b2, p(22), hydra.versionId, today, "phone");
  const week: [Branch, number, string, number, "whatsapp" | "phone" | "staff"][] = [
    [b1, 19, hydra.versionId, 1, "whatsapp"],
    [b2, 23, facial.versionId, 1, "staff"],
    [b1, 24, peel.versionId, 2, "phone"],
    [b2, 25, svc("SVC-KONSUL").versionId, 2, "whatsapp"],
    [b1, 26, svc("SVC-RF-LIFT").versionId, 3, "staff"],
    [b2, 27, peel.versionId, 4, "whatsapp"],
    [b1, 28, svc("SVC-FAC-ACNE").versionId, 5, "phone"],
    [b2, 29, hydra.versionId, 5, "whatsapp"],
    [b1, 16, svc("SVC-KONSUL").versionId, 6, "staff"],
    [b2, 17, facial.versionId, 7, "whatsapp"],
  ];
  for (const [b, i, versionId, day, channel] of week) await bookNext(b, p(i), versionId, addDays(today, day), channel);
  ctx.log("bookings");

  // 7. The clinic's public site on BOOKING_HOST: three services bookable online, Q-15 counsel opinion approved, both branches
  //    published, six treatment pages written by Marketing and reviewed by the Penanggung Jawab Klinik (Permenkes 1787/2010 copy
  //    rules), the doctor's own listing consent, then published through the writers Situs Klinik uses.
  for (const code of ["SVC-KONSUL", "SVC-FAC-GLOW", "SVC-FAC-HYDRA"]) {
    await republishService(ctx, t, code, { online_bookable: true }, "Booking online dari situs klinik");
  }
  await uploadAndApproveCompliance(ctx, t, OWN, "public_site_counsel", today);
  const publishFrom = new Date(Date.now() - 3_600_000).toISOString();
  for (const b of t.branches) await ctx.as(OWN, (db) => updateBranchProfile(db, b.id, { publish_from: publishFrom }));
  await ctx.as(MKT, (db) =>
    saveSiteSettings(db, {
      slug: PUBLIC_SITE_SLUG,
      brandName: "Klinik Estetika Nusantara",
      accentHex: "#9C4A63",
      oneLine: "Perawatan kulit estetika dengan evaluasi dokter di Kemang dan Menteng.",
      showTreatments: true,
      showBranches: true,
      showDoctors: true,
      tariffListAllowed: false,
    }),
  );
  // The logo and hero (synthetic WebP, images.ts) through the Situs Klinik upload writer, once the settings row exists.
  await ctx.as(MKT, (db) => uploadSiteMedia(db, "#9C4A63", "KN", "klinik-estetika-nusantara"));
  const webPages: [string, string, string, string, string | null, number | null][] = [
    ["SVC-KONSUL", "konsultasi-dokter-estetika", "Evaluasi kondisi kulit dan penyusunan rencana perawatan bersama dokter.", "Dokter estetika", null, null],
    ["SVC-FAC-GLOW", "facial-glow-signature", "Membersihkan kulit dan menjaga kelembapan untuk kulit yang tampak kusam.", "Terapis terlatih di bawah pengawasan dokter", "Tidak ada", null],
    ["SVC-FAC-HYDRA", "hydra-deep-cleansing", "Membersihkan pori secara mendalam dengan cairan dan hisapan lembut.", "Perawat atau terapis terlatih", "Tidak ada", null],
    ["SVC-PEEL-BRIGHT", "chemical-peeling-brightening", "Pengelupasan lapisan kulit terluar untuk membantu meratakan warna kulit.", "Dokter, atau perawat dengan supervisi dokter", "Kemerahan ringan 1-3 hari", 4],
    ["SVC-LASER-PICO", "pico-laser-rejuvenation", "Laser untuk membantu menyamarkan flek dan memperbaiki tekstur kulit.", "Dokter estetika", "Kemerahan ringan 1-2 hari", 3],
    ["SVC-INJ-BOOSTER", "skin-booster-hyaluronic", "Injeksi asam hialuronat untuk membantu hidrasi kulit dari dalam.", "Dokter estetika", "Bengkak ringan 1-2 hari", null],
  ];
  for (const [code, publicSlug, purpose, performedBy, downtime, sessions] of webPages) {
    const itemId = svc(code).itemId;
    await ctx.as(MKT, (db) => savePublicWebField(db, { itemId, publicSlug, published: true, publishPrice: false, purpose, performedBy, downtime, sessions }));
    const reviewed = await ctx.as(FH, (db) => getPublicWebReviewSource(db, itemId));
    await ctx.as(FH, (db) => approvePublicWebReview(db, itemId, { version: reviewed.activeVersion, artifactSha256: reviewed.artifactSha256 }));
  }
  await ctx.as(DOC, (db) =>
    grantDoctorListingConsent(db, {
      staffId: DOC.staffId,
      publicSlug: "dr-larasati-kusuma",
      displayName: "dr. Larasati Kusuma",
      title: "Dokter Estetika",
      scheduleSummary: "Setiap hari: Kemang 08.00-14.30, Menteng 15.00-20.30",
      focusAreas: ["Peremajaan kulit", "Laser pigmentasi", "Injeksi estetika"],
      showPhoto: false,
      showTitleAndSip: true,
    }),
  );
  const published = await ctx.as(MKT, (db) => publishPublicSite(db));
  if (!published.ok) throw new Error(`presentation layer: publishPublicSite refused: ${published.reason} ${JSON.stringify(published.violations)}`);
  ctx.log("public site");

  // 8. Ajukan Demo applications from the KlinikMu site (its endpoint's writer; one synthetic RFC 5737 address each), worked through
  //    the Pengajuan Demo states by the Platform Owner. Invented clinics (N9).
  const applications: { input: DemoApplicationInput; states: string[] }[] = [
    { input: demoApplicant("Rossa Melinda", "owner", "Klinik Kulit Sinar Wangi", "Bandung", "2-3", "+6281100006001", "Excel dan buku catatan"), states: [] },
    { input: demoApplicant("dr. Arif Hidayat", "dokter", "Klinik Rona Arunika", "Surabaya", "1", "+6281100006002", ""), states: [] },
    { input: demoApplicant("Lina Marlina", "manajer", "Klinik Kulit Puspa Kenanga", "Medan", "4-5", "+6281100006003", "Aplikasi kasir umum"), states: ["dihubungi"] },
    { input: demoApplicant("Siska Amelia", "owner", "Klinik Tirta Paramitha", "Yogyakarta", "2-3", "+6281100006004", "Sistem klinik lama"), states: ["dihubungi", "demo"] },
    { input: demoApplicant("Hendra Gunawan", "owner", "Klinik Derma Prima Sulawesi", "Makassar", "6+", "+6281100006005", "Spreadsheet"), states: ["dihubungi", "demo", "penawaran", "jadi_tenant"] },
  ];
  for (const a of applications) await submitApplication(ctx, a.input, applicationIp.next++, a.states);

  // 9. The Derma Prima application became a tenant, still in setup (Onboarding): provisioned with a WITA branch, its first-owner
  //    invitation approved by the Platform Owner (maker-checker) and accepted, the processor agreement in, checklist still open.
  const prospect = await createTenant(ctx.vendorPool, await ctx.vendor("vendor_onboarding"), {
    legalName: "PT Derma Prima Klinik Sulawesi",
    sak: "emkm",
    branchCode: "MKS",
    branchName: "Derma Prima Makassar",
    timezone: "Asia/Makassar",
    ownerName: "Hendra Gunawan",
    ownerEmail: "owner@derma-prima-sulawesi.test",
  });
  if (!prospect.ok) throw new Error(`presentation layer: createTenant(prospect) failed: ${prospect.code} (${prospect.reason ?? "unknown"})`);
  const prospectOwner = await acceptInvite(ctx, prospect.data.invitation_id, prospect.data.tenant_id, "owner@derma-prima-sulawesi.test", "Hendra Gunawan", "Derma Prima (setup)");
  const prospectTenant: Tenant = {
    id: prospect.data.tenant_id,
    legalName: "PT Derma Prima Klinik Sulawesi",
    brand: "Derma Prima (setup)",
    branches: [{ id: prospect.data.branch_id, code: "MKS", name: "Derma Prima Makassar" }],
    actors: { owner: prospectOwner },
    services: new Map(),
    products: new Map(),
    packages: new Map(),
    patients: [],
  };
  await uploadAndApproveCompliance(ctx, prospectTenant, prospectOwner, "processor_agreement_signed", today);
  const onboarding = await advanceTenant(ctx.vendorPool, await ctx.vendor("vendor_onboarding"), prospect.data.tenant_id, "onboarding", "Mulai onboarding Derma Prima");
  if (!onboarding.ok) throw new Error(`presentation layer: advanceTenant(onboarding) failed: ${onboarding.code} (${onboarding.reason ?? "unknown"})`);
  ctx.log("prospect tenant");

  // 10. A support session the onboarding team asked for on the live clinic. Its scope holds personal data, so it waits for the
  //     clinic owner's approval (Akses Vendor; TEN-17), and nothing is readable until then.
  const support = await openSession(ctx.vendorPool, await ctx.vendor("vendor_onboarding"), {
    tenantId: t.id,
    purpose: "Membantu klinik memeriksa riwayat perubahan pengaturan jadwal cabang",
    scope: ["public.branches", "public.setting_versions"],
    minutes: 60,
  });
  if (!support.ok) throw new Error(`presentation layer: openSession failed: ${support.code} (${support.reason ?? "unknown"})`);
  if (support.data.state !== "pending_approval") throw new Error(`presentation layer: the support session is ${support.data.state}, not pending_approval`);

  // 11. WhatsApp (Pesan) through the mock Graph and inbox ports only. The owner connects a verified WABA (the recorded
  //     "code-verified" Embedded Signup exchange), one number per branch, the recorded templates; four synthetic chats arrive
  //     through the Meta webhook intake signed with the mock app secret (non-production only); the front office answers two.
  const wabaPort = mockWabaGraphPort();
  const inboxPort = mockInboxPort();
  const { wabaId } = await ctx.as(OWN, (db) => startWabaSignup(db, ctx.key(), { onboardingChannel: "cloud_api" }));
  await ctx.as(OWN, (db) => completeWabaSignup(db, wabaId, "code-verified", { port: wabaPort, onboardingChannel: "cloud_api" }));
  const waNumbers = [
    { branchId: b1.id, phoneNumber: "+6281100001001", phoneNumberId: "310000000001001" },
    { branchId: b2.id, phoneNumber: "+6281100001002", phoneNumberId: "310000000001002" },
  ];
  for (const n of waNumbers) {
    const added = await ctx.as(OWN, (db) => addWaNumber(db, ctx.key(), wabaId, n, { port: wabaPort }));
    if (!added.ok) throw new Error(`presentation layer: addWaNumber refused: ${added.code}`);
  }
  await ctx.as(OWN, (db) => syncTemplates(db, { port: inboxPort }));
  const metaAppSecret = mockMetaAppSecret();
  if (!metaAppSecret) throw new Error("presentation layer: no mock Meta app secret (the KEK ring is missing)");
  const names = (
    await ctx.ownerPool.query<{ full_name: string }>(`select full_name from public.patients where id = any($1::uuid[]) order by mrn`, [[p(0), p(5), p(22)]])
  ).rows.map((r) => r.full_name);
  const waId = (i: number) => `628110000${String(2001 + i).padStart(4, "0")}`;
  const chats = [
    { line: 0, from: waId(0), name: names[0], text: "Halo kak, Sabtu ini masih ada jadwal facial di Kemang?" },
    { line: 0, from: waId(5), name: names[1], text: "Selamat siang, janji saya bisa dipindah ke minggu depan?" },
    { line: 0, from: "6281299990001", name: "Nadia Putri", text: "Halo, saya lihat di Instagram. Ada perawatan facial apa saja ya?" },
    { line: 1, from: waId(22), name: names[2], text: "Kak, klinik Menteng buka sampai jam berapa?" },
  ];
  const chatStart = Math.floor(Date.now() / 1000) - 3600;
  for (const [i, c] of chats.entries()) {
    const n = waNumbers[c.line];
    const raw = JSON.stringify(
      inboundText(
        { wabaId: EXCHANGE["code-verified"].metaWabaId, phoneNumberId: n.phoneNumberId, displayPhone: n.phoneNumber.slice(1) },
        { id: `wamid.DEMO${String(i + 1).padStart(8, "0")}`, from: c.from, name: c.name, text: c.text, at: chatStart + i * 600 },
      ),
    );
    const answer = await receiveMetaWebhook(ctx.appPool, raw, signMeta(metaAppSecret, raw));
    if (answer.status !== 200 || answer.outcomes.join() !== "processed") throw new Error(`presentation layer: webhook intake: ${JSON.stringify(answer)}`);
  }
  const kemangInbox = await ctx.as(FO, (db) => inboxList(db, "all", b1.id), { branchId: b1.id });
  for (const [from, body] of [
    [waId(0), "Halo Kak, Sabtu masih ada jadwal facial pukul 10.00 dan 13.00 di Kemang. Mau kami bantu booking?"],
    ["6281299990001", "Halo Kak Nadia, terima kasih sudah menghubungi kami. Ada Facial Glow Signature dan Hydra Deep Cleansing; mau kami kirimkan detailnya?"],
  ] as const) {
    const conv = kemangInbox.conversations.find((c) => c.contact_wa_id === from);
    if (!conv) throw new Error("presentation layer: no Kemang conversation for a seeded chat");
    await ctx.as(FO, (db) => sendInboxMessage(db, ctx.key(), conv.id, { kind: "text", body }, { port: inboxPort }), { branchId: b1.id });
  }
  ctx.log("whatsapp");

  // 12. A WhatsApp campaign Marketing scheduled for later this week (Kampanye). Sending it is the manual `campaign_send` command
  //     (Kirim sekarang), which the presentation may run; nothing sends it on its own.
  const segment = await ctx.as(MKT, (db) => saveSegment(db, ctx.key(), { name: "Pasien wanita Kemang", rules: { branch_id: b1.id, sex: "female" } }));
  const campaign = await ctx.as(MKT, (db) => saveCampaign(db, ctx.key(), { name: "Glow Akhir Tahun", code: "glow-akhir-tahun", channel: "whatsapp" }));
  const promoTemplate = (await ctx.as(MKT, (db) => templateList(db))).templates.find((x) => x.name === "promo_bulan_ini" && x.status === "approved");
  if (!promoTemplate) throw new Error("presentation layer: the recorded marketing template did not sync");
  await ctx.as(MKT, (db) =>
    scheduleCampaign(db, ctx.key(), campaign.campaignId, { segmentId: segment.segmentId, templateId: promoTemplate.id, scheduledFor: addDays(today, 3) }),
  );

  // 13. Two bookings from the public site's Booking page (its endpoint's commands with the mock OTP port): Booking Online Masuk.
  //     The key the server hashes phones and addresses with: PUBLIC_BOOKING_HMAC_SECRET, else the Better Auth secret.
  const bookingEnv = { DEPLOY_ENV: "staging", BETTER_AUTH_SECRET: ctx.opts.authSecret, PUBLIC_BOOKING_HMAC_SECRET: ctx.opts.publicBookingHmacSecret };
  const online = [
    { treatment: "facial-glow-signature", branch: "kmg", day: 2, name: "Citra Lestari", phone: "+6281100007101", birth: "1995-03-08", sex: "female" },
    { treatment: "konsultasi-dokter-estetika", branch: "mnt", day: 3, name: "Rizky Pratama", phone: "+6281100007102", birth: "1991-11-20", sex: "male" },
  ] as const;
  for (const [i, o] of online.entries()) {
    const date = addDays(today, o.day);
    const open = await getPublicBookingSlots(ctx.appPool, { slug: PUBLIC_SITE_SLUG, treatmentSlug: o.treatment, branchSlug: o.branch, date });
    if (open.state !== "open" || open.slots.length === 0) throw new Error(`presentation layer: no public booking slot for ${o.treatment} on ${date}`);
    const intentToken = randomBytes(24).toString("base64url");
    const otpCode = String(randomInt(100000, 1000000));
    const requested = await requestPublicBookingOtp(
      ctx.appPool,
      {
        slug: PUBLIC_SITE_SLUG,
        treatmentSlug: o.treatment,
        branchSlug: o.branch,
        slotStartIso: open.slots[Math.min(2, open.slots.length - 1)].startsAt,
        doctorSlug: null,
        sourceTag: "situs-perawatan",
        phoneE164: o.phone,
        patientName: o.name,
        birthDate: o.birth,
        sex: o.sex,
        otpCode,
        intentToken,
        clientIp: `198.51.100.${30 + i}`,
      },
      bookingEnv,
      createMockPublicBookingOtpPort(bookingEnv),
    );
    if (requested.state !== "otp_sent") throw new Error(`presentation layer: public booking OTP: ${requested.state}`);
    const booked = await verifyPublicBookingOtpAndBook(ctx.appPool, { slug: PUBLIC_SITE_SLUG, intentToken, otpCode, commandKey: ctx.key() }, bookingEnv);
    if (booked.state !== "confirmed" && booked.state !== "held") throw new Error(`presentation layer: public booking: ${booked.state}`);
  }
  ctx.log("online bookings");

  return {
    vendorLogins: EXTRA_VENDOR_LOGINS.length,
    openVisits: 4,
    bookings,
    onlineBookings: online.length,
    demoApplications: applications.length,
    waNumbers: waNumbers.length,
    chats: chats.length,
    prospectTenantId: prospect.data.tenant_id,
    supportSessionId: support.data.id,
  };
}

// A first-owner invitation: approved by the Platform Owner (maker-checker), accepted with a new account, TOTP enrolled.
export async function acceptInvite(ctx: Ctx, invitationId: string, tenantId: string, email: string, displayName: string, brand: string): Promise<Actor> {
  const approved = await approveOwnerInvite(ctx.vendorPool, await ctx.vendor("platform_owner"), invitationId);
  if (!approved.ok) throw new Error(`presentation layer: approveOwnerInvite failed: ${approved.code} (${approved.reason ?? "unknown"})`);
  const password = generateDemoPassword(email);
  const accepted = await acceptOwnerWithNewAccount(ctx.appPool, ctx.appAuth, approved.data.token, password);
  if (!accepted || accepted.tenantId !== tenantId) throw new Error("presentation layer: acceptOwnerWithNewAccount failed");
  const ip = `203.0.113.${200 + (ctx.credentials.accounts.length % 50)}`;
  const en = await enrollTotp(ctx.appAuth, ctx.opts.appUrl, "/api/auth", email, password, ip);
  await ctx.wait(11);
  ctx.credentials.accounts.push({ role: "owner", email, displayName, password, totpSecret: en.totpSecret, totpUri: en.totpUri, branches: ["*"], tenant: brand });
  return {
    tenantId,
    role: "owner",
    email,
    displayName,
    accountId: accepted.accountId,
    staffId: accepted.staffId,
    branches: [],
    password,
    totpSecret: en.totpSecret,
    ip,
    client: en.client,
  };
}

function credOf(ctx: Ctx, role: string): { password: string; totpSecret: string | null } {
  const a = ctx.credentials.accounts.find((x) => x.role === role && !x.tenant);
  if (!a) throw new Error(`presentation layer: no ${role} login in the credentials file`);
  return a;
}

// ---------------------------------------------------------------------------------------------------------------------------

export type PresentationSummary = {
  phases: string[];
  history: unknown;
  today: TodaySummary | null;
  accounts: number;
  credentialsFile: string;
};

export async function applyPresentationLayer(opts: PresentationOptions): Promise<PresentationSummary> {
  const env = opts.env ?? process.env;
  const repoRoot = opts.repoRoot ?? REPO_ROOT;
  const target: GuardTarget = {
    urls: {
      DATABASE_URL: opts.ownerDatabaseUrl,
      APP_DATABASE_URL: opts.appDatabaseUrl,
      AUTH_DATABASE_URL: opts.authDatabaseUrl,
      VENDOR_DATABASE_URL: opts.vendorDatabaseUrl,
      ...(opts.executorDatabaseUrl ? { EXECUTOR_DATABASE_URL: opts.executorDatabaseUrl } : {}),
    },
    demoDb: opts.demoDb,
    env,
  };
  assertPresentationUrls(target);
  assertOutsideRepo(opts.credentialsFile, repoRoot);
  if (opts.phases.includes("history") && (!opts.clockFile || !opts.executorDatabaseUrl)) {
    throw new Error("presentation layer: the history phase needs the demo clock (DEMO_FAKETIME_FILE) and EXECUTOR_DATABASE_URL");
  }
  if (!opts.authSecret || opts.authSecret.length < 32) throw new DemoGuardError("INVALID_AUTH_CONFIG", "REFUSED: authSecret (>= 32 chars) is required");

  const ownerPool = new pg.Pool({ connectionString: opts.ownerDatabaseUrl, max: 4 });
  ownerPool.on("error", () => {});
  ownerPool.on("connect", (c) => c.on("error", () => {}));
  let leader: pg.PoolClient | undefined;
  let lost: Error | null = null;
  let closing = false;
  const pools: pg.Pool[] = [];
  try {
    // The leader session: SEED_LOCK_KEY (no seed, reset or second layer run at the same time) and the run's probe key, held at
    // session level (no transaction stays open: the clock moves between commands), then the guard again under the lock.
    leader = await ownerPool.connect();
    leader.on("error", (e) => {
      if (!closing) lost ??= e;
    });
    const got = (await leader.query<{ ok: boolean }>(`select pg_try_advisory_lock($1) as ok`, [SEED_LOCK_KEY])).rows[0].ok;
    if (!got) throw new PresentationGuardError("BUSY", "REFUSED: a demo seed, reset or layer run holds the demo lock");
    const probe = randomAdvisoryLockKey();
    await leader.query(`select pg_advisory_lock($1)`, [probe]);
    await assertPresentationDatabase(leader, target);
    const identity = await readDbIdentity(leader);
    const alive = () => {
      if (lost) throw new DemoGuardError("FENCE_LOST", `REFUSED: the layer's lock session was lost (${lost.message})`);
    };
    const guard = (p: pg.Pool, label: string) => guardVerifiedPool(p, { leaderIdentity: identity, label, runProbeKey: probe, assertFenceAlive: alive, bypassClients: new WeakSet([leader!]) });
    guard(ownerPool, "DATABASE_URL");
    const appPool = guard(await openAppPool({ connectionString: opts.appDatabaseUrl, max: 6 }, APP_GROUP_ROLE), "APP_DATABASE_URL");
    const authPool = guard(await openAppPool({ connectionString: opts.authDatabaseUrl, max: 4 }, AUTH_GROUP_ROLE), "AUTH_DATABASE_URL");
    const vendorPool = guard(await openAppPool({ connectionString: opts.vendorDatabaseUrl, max: 4 }, VENDOR_GROUP_ROLE), "VENDOR_DATABASE_URL");
    pools.push(appPool, authPool, vendorPool);
    const executorPool = opts.executorDatabaseUrl
      ? guard(await openAppPool({ connectionString: opts.executorDatabaseUrl, max: 2 }, EXECUTOR_GROUP_ROLE), "EXECUTOR_DATABASE_URL")
      : null;
    if (executorPool) pools.push(executorPool);

    const appAuth = createAuth({ pool: authPool, baseURL: opts.appUrl, secret: opts.authSecret, roles: roleSource(appPool) });
    const vendorAuth = createAuth({
      pool: authPool,
      baseURL: opts.vendorUrl,
      surface: "vendor",
      secret: opts.authSecret,
      roles: async () => [],
      allowAddress: async (ip) => (await vendorPool.query<{ ok: boolean }>(`select public.vendor_console_ip_allowed($1) as ok`, [ip])).rows[0].ok,
    });
    const vendorIp = (await leader.query<{ ip: string }>(`select host($1::cidr) as ip`, [opts.vendorAllowlistCidr])).rows[0].ip;
    const credentials = JSON.parse(readFileSync(opts.credentialsFile, "utf8")) as CredentialsFile;
    const clock = opts.clockFile ? new DemoClock(opts.clockFile, realClock(env)) : null;
    clock?.assertFaked();

    const vendorSessions = new Map<string, { client: AuthSessionClient; at: number }>();
    const stepClients = new Map<string, AuthSessionClient>();
    const ctx = {
      ownerPool,
      appPool,
      authPool,
      vendorPool,
      executorPool,
      appAuth,
      vendorAuth,
      opts,
      vendorIp,
      clock,
      brands: [],
      credentials,
      key: () => randomUUID(),
      as: async (actor, fn, o = {}) => {
        alive();
        const c = await resolveContext(appPool, actor.accountId, { tenantId: actor.tenantId, actingRole: actor.role, activeBranchId: o.branchId ?? actor.branch });
        return withTenantContext(appPool, { ...c, session: o.session }, fn);
      },
      // A vendor console session (password + TOTP), reused while its gate stays ok and its second factor is younger than the
      // console writers' 10 minutes (8 here, for margin).
      vendor: async (label) => {
        const cached = vendorSessions.get(label);
        if (cached && Date.now() - cached.at < 8 * 60_000) {
          const s = await vendorAuth.checkSession(cached.client.headers(), { activity: true });
          if (s.gate === "ok") return { token: s.token, ip: vendorIp, sessionId: s.sessionId };
        }
        const cred = credOf(ctx, label);
        const email = ctx.credentials.accounts.find((a) => a.role === label && !a.tenant)!.email;
        await ctx.wait(11);
        const client = await signIn(vendorAuth, opts.vendorUrl, VENDOR_AUTH_BASE_PATH, email, cred.password, cred.totpSecret, vendorIp);
        const s = await vendorAuth.checkSession(client.headers(), { activity: true });
        if (s.gate !== "ok") throw new Error(`presentation layer: vendor ${label} session gate ${s.gate}`);
        vendorSessions.set(label, { client, at: Date.now() });
        return { token: s.token, ip: vendorIp, sessionId: s.sessionId };
      },
      // A fresh clinical step-up for a doctor's signature: a new sign-in whenever the session is no longer ok (idle lock).
      stepUp: async (actor) => {
        let client = stepClients.get(actor.accountId) ?? actor.client;
        let check = client ? await appAuth.checkSession(client.headers(), { activity: true }) : { gate: "anonymous" as const };
        if (!client || check.gate !== "ok") {
          if (!actor.password || !actor.totpSecret) throw new Error(`presentation layer: ${actor.email} cannot sign in (no stored password or TOTP)`);
          await ctx.wait(11);
          client = await signIn(appAuth, opts.appUrl, "/api/auth", actor.email, actor.password, actor.totpSecret, actor.ip);
          stepClients.set(actor.accountId, client);
          check = await appAuth.checkSession(client.headers(), { activity: true });
          if (check.gate !== "ok") throw new Error(`presentation layer: ${actor.email} session gate ${check.gate}`);
        }
        const stepUp = await appAuth.stepUp(client.headers(), totp(actor.totpSecret!));
        if (!stepUp) throw new Error(`presentation layer: no step-up proof for ${actor.email}`);
        return { binding: check.binding, stepUp };
      },
      // Moves the fake clock on by `seconds` (history only; at real time it is a no-op).
      tick: (seconds: number) => {
        if (clock) clock.moveTo(new Date(Date.now() + seconds * 1000));
      },
      // Spacing for the sign-in rate limit: the fake clock moves on in history; at real time it waits.
      wait: async (seconds: number) => {
        if (clock) clock.moveTo(new Date(Date.now() + seconds * 1000));
        else await new Promise((r) => setTimeout(r, seconds * 1000));
      },
      log: (msg: string) => {
        if (!opts.quiet) console.error(`[presentation ${new Date().toISOString()}] ${msg}`);
      },
    } as Omit<Ctx, "main"> as Ctx;
    ctx.main = await loadTenant(ctx, BASE_TENANT_LEGAL_NAME, "Klinik Estetika Nusantara");
    const applicationIp = { next: 10 };

    let history: unknown = null;
    if (opts.phases.includes("history")) {
      const { runHistory } = await import("./history.ts");
      history = await runHistory(ctx, applicationIp);
    }
    let today: TodaySummary | null = null;
    if (opts.phases.includes("today")) {
      // The stamp comes from real time (new Date() reads the fake clock here); the clock only moves forward.
      if (clock) clock.advanceTo(todayStamp(clock.realNow()));
      today = await applyToday(ctx, applicationIp);
    }
    await drainLedger(ctx);

    const written = writeCredentialsFile(opts.credentialsFile, { ...credentials, layer: "HYG-AUDIT-104 presentation", accounts: credentials.accounts }, { repoRoot });
    return { phases: opts.phases, history, today, accounts: credentials.accounts.length, credentialsFile: written };
  } finally {
    closing = true;
    for (const p of pools) await p.end().catch(() => {});
    if (leader) {
      await leader.query(`select pg_advisory_unlock_all()`).catch(() => {});
      leader.release();
    }
    await ownerPool.end().catch(() => {});
  }
}

// The today phase's stamp under the demo clock: the run's real time inside business hours (08:00-21:00 WIB); after them an earlier
// business hour today (20:30); before them there is no earlier business hour today, so the run refuses (never a future time).
export function todayStamp(realNow: Date): Date {
  const ymd = ymdIn(realNow);
  const open = atWib(ymd, "08:00");
  const late = atWib(ymd, "20:30");
  if (realNow < open) throw new Error("the today layer runs after 08:00 WIB (before it there is no business hour of today yet; after 21:00 it is stamped 20:30)");
  return realNow < atWib(ymd, "21:00") ? realNow : late;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const e = process.env;
  const need = ["DATABASE_URL", "APP_DATABASE_URL", "AUTH_DATABASE_URL", "VENDOR_DATABASE_URL", "DEMO_DB", "DEMO_CREDENTIALS_FILE", "APP_URL", "VENDOR_URL", "BETTER_AUTH_SECRET", "DEMO_VENDOR_ALLOWLIST_CIDR", "KEK_FILE"];
  const missing = need.filter((k) => !e[k]);
  const phases = process.argv.slice(2).filter((p): p is "history" | "today" => p === "history" || p === "today");
  if (missing.length || phases.length === 0) {
    console.error(`usage: presentation.ts history|today ... (missing: ${missing.join(", ") || "phases"})`);
    process.exit(2);
  }
  // No top-level await here: history.ts, which the history phase imports dynamically, imports this module, and that import
  // would wait for this module's own evaluation to finish (a deadlock: the process idles forever).
  void applyPresentationLayer({
    ownerDatabaseUrl: e.DATABASE_URL!,
    appDatabaseUrl: e.APP_DATABASE_URL!,
    authDatabaseUrl: e.AUTH_DATABASE_URL!,
    vendorDatabaseUrl: e.VENDOR_DATABASE_URL!,
    executorDatabaseUrl: e.EXECUTOR_DATABASE_URL,
    demoDb: e.DEMO_DB!,
    credentialsFile: e.DEMO_CREDENTIALS_FILE!,
    appUrl: e.APP_URL!,
    vendorUrl: e.VENDOR_URL!,
    authSecret: e.BETTER_AUTH_SECRET!,
    vendorAllowlistCidr: e.DEMO_VENDOR_ALLOWLIST_CIDR!,
    publicBookingHmacSecret: e.PUBLIC_BOOKING_HMAC_SECRET,
    clockFile: e.DEMO_FAKETIME_FILE,
    phases,
  }).then(
    // Counts and the credentials path only: never a password or TOTP secret.
    (summary) => console.log(JSON.stringify({ event: "presentation_layer_applied", ...summary })),
    // Exit at once: a pool opened before the failure must not keep the process (and the seed waiting on it) alive.
    (err: Error) => {
      console.error(err.stack ?? String(err));
      process.exit(1);
    },
  );
}

