// DEL-2 isolation gate: discovers every tenant-facing surface and matches it to a
// cross-tenant negative case. Conventions (DEC-008):
// - route: every App Router `page.*`, `route.*` or parallel-route `default.*` under
//   src/app (plus metadata routes); id is the URL path with route groups removed and
//   `#file` for non-page files, e.g. src/app/(app)/pasien/[id]/page.tsx -> /pasien/[id],
//   src/app/(app)/@panel/default.tsx -> /@panel#default
// - action: every module under src whose first statement is "use server" (Server
//   Actions are POST endpoints); id is its path without extension
// - job:   every module under src/workers (tests excluded); id is its path without extension
// - export: every `*.export.ts` under src; id is its path without extension
// Routers outside src/app (root app/, pages/, src/pages/) are refused outright, and
// function-level "use server" (inline actions) is forbidden by ESLint, so every Server
// Action lives in a discoverable module.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

export type SurfaceKind = "route" | "action" | "job" | "export";
export type Surface = { kind: SurfaceKind; id: string; file: string };

function walk(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

const CODE = /\.(ts|tsx|js|jsx|mjs|cts|mts)$/;
// Files Next.js serves as HTTP endpoints: pages, route handlers, parallel-route defaults
// and metadata routes (which can render tenant data).
const ROUTE_FILE =
  /^(page|route|default|opengraph-image|twitter-image|icon|apple-icon|sitemap|robots|manifest)\.(ts|tsx|js|jsx|mjs)$/;
const TEST = /\.(test|spec)\.(ts|tsx|js|jsx|mjs|cts|mts)$/;

// Route groups `(name)` are dropped; intercepting markers `(.)x`, `(..)x`, `(...)x` are
// kept so an intercepted page never shares an id with the page it intercepts. The file
// name is appended for non-page files so page, default and metadata routes stay apart.
export function routeId(appRelative: string): string {
  const parts = appRelative.split(sep);
  const file = (parts.pop() ?? "").replace(CODE, "");
  const segments = parts.filter((s) => !/^\([^.)][^)]*\)$/.test(s));
  const path = "/" + segments.join("/");
  return file === "page" ? path : `${path}#${file}`;
}

export function discoverSurfaces(root: string): Surface[] {
  const src = join(root, "src");
  const app = join(src, "app");
  const out: Surface[] = [];
  for (const file of walk(app)) {
    const name = file.split(sep).pop() ?? "";
    if (ROUTE_FILE.test(name)) {
      out.push({ kind: "route", id: routeId(relative(app, file)), file: relative(root, file) });
    }
  }
  for (const file of walk(src)) {
    if (CODE.test(file) && !TEST.test(file) && isServerActionModule(file)) {
      out.push({ kind: "action", id: relative(src, file).replace(CODE, ""), file: relative(root, file) });
    }
  }
  for (const file of walk(join(src, "workers"))) {
    if (CODE.test(file) && !TEST.test(file)) {
      out.push({ kind: "job", id: relative(src, file).replace(CODE, ""), file: relative(root, file) });
    }
  }
  for (const file of walk(src)) {
    if (/\.export\.(ts|tsx|js|mjs)$/.test(file)) {
      out.push({
        kind: "export",
        id: relative(src, file).replace(CODE, ""),
        file: relative(root, file),
      });
    }
  }
  return out.sort((a, b) => `${a.kind}:${a.id}`.localeCompare(`${b.kind}:${b.id}`));
}

// A module-level "use server" directive: the first statement, after comments.
export function isServerActionModule(file: string): boolean {
  let text = readFileSync(file, "utf8").trimStart();
  for (;;) {
    const comment = /^(\/\/[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)/.exec(text);
    if (!comment) break;
    text = text.slice(comment[0].length).trimStart();
  }
  return /^["']use server["']/.test(text);
}

// Next.js serves these instead of (or beside) src/app; the gate cannot see them.
export function foreignRouters(root: string): string[] {
  return ["app", "pages", "src/pages"].filter((d) => existsSync(join(root, d)));
}

export function duplicateSurfaces(surfaces: readonly Surface[]): string[] {
  const seen = new Map<string, string[]>();
  for (const s of surfaces) seen.set(`${s.kind}:${s.id}`, [...(seen.get(`${s.kind}:${s.id}`) ?? []), s.file]);
  return [...seen].filter(([, files]) => files.length > 1).map(([k, f]) => `${k}: ${f.join(", ")}`);
}

export type SurfaceRef = { kind: SurfaceKind; id: string };
export type Exemption = SurfaceRef & { reason: string };

// Surfaces without tenant data. Each needs a reason; a stale exemption fails the gate.
// Account-level auth surfaces (T-006) run as clinic_auth, which has no privilege on any
// tenant table (tests/auth proves it); they are exempt until they read tenant data.
const AUTH = "account-level auth (clinic_auth role, no tenant tables; tests/auth)";
// Vendor console sign-in surfaces (T-021): same account store and clinic_auth role on the
// vendor host, sessions marked surface = vendor (tests/vendor/host.test.ts).
const VENDOR_AUTH = "vendor-console account-level auth (clinic_auth role, no tenant tables; tests/vendor/host.test.ts)";
// KlinikMu's own site (HYG-AUDIT-93, DEC-219): reached only through the SITE_HOST rewrite, refused on every other host
// (tests/platform/hosts.test.ts); fixed product text plus the public vendor identity from vendor_identity() (0017), no tenant row.
const SITE = "KlinikMu site page on SITE_HOST only (HYG-AUDIT-93; tests/platform/hosts.test.ts, tests/ui/site.spec.ts): fixed text and the public vendor identity (vendor_identity(), 0017), no tenant context or row";
export const EXEMPT: Exemption[] = [
  { kind: "route", id: "/audit/pemeriksaan-akses", reason: "takes only a month; tenant, branch and reader come from the acting context in the database (record_access_sample, 0214); tests/access/readers.test.ts: the facility head of B reads none of A's openings or checks" },
  { kind: "action", id: "app/(app)/audit/pemeriksaan-akses/actions", reason: "takes only a month and a note, no id: the row goes to the acting tenant and branch (record_access_check, 0214); tests/access/readers.test.ts: A's check does not show for B" },
  { kind: "route", id: "/audit/kebijakan-akses", reason: "a fixed text with the clinic, branch and name of the acting context; takes nothing from the client" },
  { kind: "route", id: "/api/auth/[...all]#route", reason: AUTH },
  { kind: "route", id: "/masuk", reason: AUTH },
  { kind: "route", id: "/verifikasi", reason: AUTH },
  { kind: "route", id: "/aktifkan-2fa", reason: AUTH },
  { kind: "route", id: "/terkunci", reason: AUTH },
  { kind: "action", id: "app/(auth)/terkunci/actions", reason: AUTH },
  { kind: "route", id: "/api/v1/activity#route", reason: "HYG-AUDIT-120 input report for the idle lock: returns a bare status and stamps or locks only the request's own session; GET compares one staff id with the caller's own (tests/auth/activity-report.test.ts proves another clinic's session is untouched and its cookies select nothing)" },
  { kind: "route", id: "/undangan", reason: "invitation link page (/undangan#<token>, HYG-AUDIT-69): renders no data itself; its client component posts the token to the actions below (tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/undangan/[token]#route", reason: "old path-form invitation link (HYG-AUDIT-69): GET handler with a fixed page that never reads the token; its script moves the token to the fragment form in the browser; no data (tests/auth/link-token.test.ts)" },
  { kind: "action", id: "app/(auth)/undangan/actions", reason: "invitation view and acceptance: shows only the invited name, clinic, roles and email for a valid token, creates the invited account and membership from the token only (tests/org/access.test.ts, tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/masuk/klinik/[kunci]#route", reason: "the clinic's sign-in link (0647): stores the key of the address in a cookie and sends on to /masuk; looks nothing up, the answer is the same for every key (tests/org/sign-in-look.test.ts)" },
  { kind: "route", id: "/masuk/klinik/[kunci]/[berkas]#route", reason: "logo, icons and manifest before the sign-in (0647): only the pictures of the look in force behind a 122-bit key; another clinic's picture under the key is the same 404 (tests/org/sign-in-look.test.ts)" },
  { kind: "action", id: "app/(auth)/masuk/clinic-actions", reason: "forgets the clinic of this browser: deletes one cookie, reads nothing, takes nothing from the client (0647)" },
  { kind: "route", id: "/masuk/bantuan", reason: "help before the sign-in: fixed text plus the public identity and address of KlinikMu (vendor_identity(), 0017); no session, no tenant, nothing from the client" },
  { kind: "route", id: "/masuk/autentikator-baru", reason: "reads only whether the account of this very session has a working authenticator (clinic_auth role, no tenant tables), takes no id (tests/auth/sign-in-steps.test.ts); where it goes next is the action app/(auth)/masuk/after, which has its own case" },
  { kind: "route", id: "/masuk/pulihkan", reason: "IAM-15 recovery link page (/masuk/pulihkan#<token>, HYG-AUDIT-69): renders no data itself; its client component posts the token to the actions below (tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/masuk/pulihkan/[token]#route", reason: "old path-form IAM-15 recovery link (HYG-AUDIT-69): GET handler with a fixed page that never reads the token; its script moves the token to the fragment form in the browser; no data (tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/audit/internal/aktivitas", reason: "old address: reads nothing, only sends on to /audit/internal with its filters (tests/reporting/activity-page.test.ts)" },
  { kind: "route", id: "/masuk/dipulihkan", reason: "IAM-15 holder notice after sign-in: reads only the caller's own staff-addressed notification under RLS in its active context, else redirects (tests/auth/recovery.test.ts)" },
  { kind: "action", id: "app/(auth)/masuk/dipulihkan/actions", reason: "IAM-15 holder notice: takes no id from the client; acknowledges only the notification recoveryNotice found under the caller's own RLS context, through notification_ack (visibility checked in SQL). Only the holder sees the notice: tests/auth/recovery.test.ts (\"the holder sees a one-time notice\"); notification_ack on another tenant's notification is refused in the gate case tests/isolation/cases/hyg-nav-1.cases.ts (app/(app)/saya/notifikasi/actions, attempt ack)" },
  { kind: "action", id: "app/(auth)/masuk/pulihkan/actions", reason: "IAM-15 recovery link view and use: shows only the holder's name, clinic and email for an open, unexpired token; resets only the account the token's grant names, re-checked after staff_access (tests/auth/recovery.test.ts, tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/vendor", reason: "Beranda of the console (0401): platform page, no tenant context; clinic_vendor has no tenant-table privilege; vendor_console_home and vendor_console_shell behind vendor_guard return ids, clinic and vendor staff names, states, codes, dates and counts per vendor role (tests/vendor/home.test.ts)" },
  { kind: "route", id: "/[...lain]#route", reason: "404 for an address no page answers to: the fixed document of the proxy; no session, no database, never repeats the address" },
  { kind: "route", id: "/vendor/[...rest]", reason: "vendor console not-found for unknown paths; renders no data (T-021)" },
  { kind: "route", id: "/vendor/masuk", reason: VENDOR_AUTH },
  { kind: "route", id: "/vendor/masuk/bantuan", reason: "help before the console sign-in: a fixed text; no session, no database, nothing from the client" },
  { kind: "route", id: "/vendor/masuk/autentikator-baru", reason: VENDOR_AUTH },
  { kind: "route", id: "/vendor/verifikasi", reason: VENDOR_AUTH },
  { kind: "route", id: "/vendor/aktifkan-2fa", reason: VENDOR_AUTH },
  { kind: "route", id: "/vendor/api/auth/[...all]#route", reason: VENDOR_AUTH },
  { kind: "route", id: "/saya/keamanan", reason: "Profil & Keamanan (DEC-033): only this account's auth rows on this surface, by the request's session (tests/auth/security.test.ts lists and ends only own sessions)" },
  { kind: "action", id: "app/(app)/saya/keamanan/actions", reason: "ends one of this account's own other sessions; another account's session id is refused (tests/auth/security.test.ts)" },
  { kind: "route", id: "/saya/uji-kamera", reason: "camera test (DEC-438), staging and local only: no table and no clinic data; lists only what this member of staff sent, from the memory of the server (tests/platform/camera-test.test.ts proves another clinic and another member of staff see nothing)" },
  { kind: "route", id: "/saya/uji-kamera/foto/[foto]#route", reason: "one photo of the camera test (DEC-438), staging and local only: no table; kept and read under the caller's own clinic and staff id, another's number is a 404 (tests/platform/camera-test.test.ts)" },
  { kind: "route", id: "/vendor/keamanan", reason: "vendor Keamanan Akun (DEC-033): own auth rows on the vendor surface only (tests/auth/security.test.ts)" },
  { kind: "route", id: "/vendor/tenant/baru", reason: "Tambah Klinik form; renders no tenant data; the write runs vendor_console_tenant_create behind vendor_guard (tests/vendor/tenants.test.ts)" },
  { kind: "route", id: "/vendor/tenant/[id]", reason: "vendor console platform page: clinic_vendor has no tenant-table privilege; vendor_console_tenant_detail returns registry state, legal name, branches, owner presence, agreement flag and invitations only, never staff, patient or clinical data (tests/vendor/tenants.test.ts key list); Siklus Hidup reads vendor_console_lifecycle_list for this tenant only — vendor staff names and request reasons, never clinic rows (tests/vendor/audit-wave2.test.ts \"the lifecycle list of tenant A never answers tenant B's requests\")" },
  { kind: "route", id: "/vendor/api/console/[action]#route", reason: "vendor console writes (T-023): JSON POST, Origin and vendor session checked, every function behind vendor_guard as clinic_vendor; session-end only own sessions (tests/vendor/tenants.test.ts, tests/vendor/host.test.ts); HYG-AUDIT-69: sessionless staff-invite-lookup returns only the invited name, email and vendor roles for a valid token, like staff-invite-accept (tests/auth/link-token.test.ts); HYG-AUDIT-2: profile-save, residency-opinion-set, evidence-submit/decide, ip-enforcement-set (platform singletons, no tenant rows), lifecycle-request/decide/cancel (tenant from the stored request; billing requests refused) (tests/vendor/audit-wave2.test.ts, tests/vendor/tree.spec.ts); support-open/extend/end: extend and end by the opener only, another operator gets not_opener / not_open and the session stays active (tests/vendor/support.test.ts \"one extension, by the opener\", \"only the opener ends a session\"); HYG-AUDIT-50: staff-roles and ip-allowlist-set (platform rows only; refusals, and clinic_app cannot execute them, the console role reads no tenant table: tests/vendor/sweep-w12.test.ts); HYG-AUDIT-94: demo-application-set (site_demo_applications only, platform_owner and onboarding, a stale state refused, every outcome logged; clinic_app cannot execute it: tests/vendor/demo-applications.test.ts)" },
  { kind: "route", id: "/vendor/onboarding", reason: "Konsol Vendor › Onboarding (T-027, UX-41): platform page, no tenant context; lists onboarding tenants from vendor_console_tenants (state, legal name, branch count) behind vendor_guard as clinic_vendor (tests/vendor/checklist.test.ts)" },
  { kind: "route", id: "/vendor/onboarding/[id]", reason: "onboarding checklist (T-027, UX-41): vendor_console_checklist returns checklist item keys, statuses, vendor notes, vendor staff names, go-live blockers and date for the asked tenant only, never staff, patient or clinical data; a branch item of another tenant is not found (tests/vendor/checklist.test.ts cross-tenant case)" },
  { kind: "route", id: "/vendor/tagihan", reason: "Konsol Vendor › Tagihan Server (T-103, UX-43): platform page, no tenant context; clinic_vendor has no tenant-table privilege; vendor_console_billing behind vendor_guard returns allowlisted billing fields per tenant (no provider body, no payment instruction, no clinic data) (tests/vendor/billing/console.test.ts)" },
  { kind: "route", id: "/vendor/tagihan/[id]", reason: "Konsol Vendor › Tagihan Server detail (T-103, UX-43): platform page as /vendor/tenant/[id]; vendor_console_billing(token, ip, tenant) behind vendor_guard, allowlisted fields only; writes through the console route (tests/vendor/billing/console.test.ts)" },
  { kind: "route", id: "/vendor/tagihan/pengaturan", reason: "Konsol Vendor › Tagihan Server › Pajak & Rekening (0331, UX-43): the vendor's own billing values, no tenant row at all; vendor_console_billing_settings behind vendor_guard (tests/vendor/billing/decisions.test.ts)" },
  { kind: "route", id: "/vendor/tagihan/bukti-potong/[id]#route", reason: "The PPh 23 slip a clinic sent to the vendor (0331): platform route, no tenant context; vendor_console_slip_file behind vendor_guard (finance, platform owner, auditor), every read logged with the tenant; a clinic session or another vendor role is refused (tests/vendor/billing/decisions.test.ts)" },
  { kind: "route", id: "/vendor/integrasi", reason: "old address: reads nothing, only sends on to Kesehatan Sistem or the clinic's record (tests/vendor/tree.spec.ts)" },
  { kind: "route", id: "/vendor/tagihan/[id]/cetak/[invoice]", reason: "the paper of one bill (0604): platform route as /vendor/tagihan/[id]; vendor_console_bill_paper behind vendor_console_reader takes the clinic and the bill together, a bill of another clinic is not found (tests/vendor/billing/console.test.ts)" },
  { kind: "route", id: "/vendor/kesehatan", reason: "Konsol Vendor › Kesehatan Platform (T-118, UX-45, PR-62): platform page, no tenant context; clinic_vendor has no tenant-table privilege; vendor_console_health behind vendor_guard (platform_owner, support) returns per-tenant counts, ages and sanitised codes only — no patient, contact, payload, body, amount or order ref (tests/vendor/health.test.ts)" },
  { kind: "route", id: "/vendor/sesi", reason: "Konsol Vendor › Sesi Dukungan (T-129, UX-44, PR-60; HYG-AUDIT-2 G-03): platform page, no tenant context; clinic_vendor has no tenant-table privilege; vendor_console_support_list behind vendor_console_guard, shown through projectRows (session id, clinic id, state, number of object kinds, two timestamps, extended and mine flags) — never the purpose, operator or end reason of a session; the Ajukan Sesi form lists the static support_object_kinds catalogue (no tenant data); ?tenant=A returns no session of B on a real database (tests/vendor/support.test.ts \"Konsol Vendor › Sesi Dukungan: clinic filter and safe projection\"); role gate and strict ?tenant= (tests/vendor/tree.spec.ts)" },
  { kind: "route", id: "/vendor/sesi/[id]", reason: "Data Sesi Dukungan (VW-5, PR-53, TEN-17): the one console page that does show rows of a clinic, so not free of tenant data: it runs as clinic_operator inside withSupportSession, a login this gate has no pool for. Its cross-clinic negatives stand in tests/vendor/support-scope.test.ts (\"the data page of a session\"): another clinic's rows, a kind that was not approved, another vendor person, before the approval and after the end are all refused or empty" },
  { kind: "route", id: "/vendor/profil", reason: "Konsol Vendor › Profil Vendor (T-129 + HYG-024, UX-34): platform singleton vendor_profile + vendor_go_live_blockers() behind vendor_guard (platform_owner only) as clinic_vendor; no tenant rows (tests/vendor/console-readers.test.ts)" },
  { kind: "route", id: "/vendor/flag", reason: "Konsol Vendor › Fitur Khusus Klinik (T-129 + HYG-024, ADR-7): platform_feature_flags & tenant_feature_flags with the writer vendor_console_flag_set (0429) behind vendor_guard (platform_owner only); clinic reads via feature_flag_on(key) bound strictly to app.tenant_id (tests/vendor/console-readers.test.ts)" },
  { kind: "route", id: "/pratinjau/[token]/[[...path]]", reason: "preview of a custom design on the booking host (0429): the signed token names one clinic's slug and design for 30 minutes; draws only that clinic's published copy through public_site_by_slug; a changed or ended token opens nothing (tests/public/site-designs.test.ts)" },
  { kind: "route", id: "/pratinjau/[token]/berkas/[...ref]#route", reason: "the published pictures of the clinic named by the preview token; another clinic's slug in the path is a 404 (tests/public/design-preview.test.ts)" },
  { kind: "route", id: "/vendor/desain-situs", reason: "Desain Situs Klinik (0429, ADR-7): console page of the platform owner; design keys, states and reasons per clinic, no tenant row; step-up on every write, another clinic untouched (tests/vendor/site-designs.test.ts)" },
  { kind: "route", id: "/vendor/templat", reason: "Konsol Vendor › Templat Global (T-129 + HYG-024, UX-54): platform vendor_legal_templates plain-text legal templates behind vendor_guard (platform_owner only); no tenant data (tests/vendor/console-readers.test.ts)" },
  { kind: "route", id: "/manifest.webmanifest#route", reason: "the home screen manifest of the staff app: a fixed JSON (name, start page, our own icons), no database, no tenant (tests/platform/hosts.test.ts, tests/ui/edges.spec.ts)" },
  { kind: "route", id: "/vendor/gangguan", reason: "Gangguan & Pengumuman: console page of KlinikMu staff behind vendor_guard as clinic_vendor; platform rows only (0399). A clinic reads its own open notices through platform_notices_open, bound to its tenant: another clinic reads nothing (tests/vendor/platform-operation.test.ts \"TEN-17: a notice reaches its clinic and nobody else\")" },
  { kind: "route", id: "/vendor/gangguan/baru", reason: "Gangguan & Pengumuman: console page of KlinikMu staff behind vendor_guard as clinic_vendor; platform rows only (0399). A clinic reads its own open notices through platform_notices_open, bound to its tenant: another clinic reads nothing (tests/vendor/platform-operation.test.ts \"TEN-17: a notice reaches its clinic and nobody else\")" },
  { kind: "route", id: "/vendor/gangguan/[id]", reason: "Gangguan & Pengumuman: console page of KlinikMu staff behind vendor_guard as clinic_vendor; platform rows only (0399). A clinic reads its own open notices through platform_notices_open, bound to its tenant: another clinic reads nothing (tests/vendor/platform-operation.test.ts \"TEN-17: a notice reaches its clinic and nobody else\")" },
  { kind: "route", id: "/vendor/tim", reason: "Tim Vendor (HYG-003): platform page, no tenant context or data; vendor_console_staff_list behind vendor_guard as clinic_vendor (tests/vendor/team.test.ts)" },
  { kind: "route", id: "/vendor/sambungan-api", reason: "Sambungan API (0431): console page of KlinikMu staff, no tenant context; clinic_vendor has no table privilege; vendor_console_api_list behind vendor_console_guard returns flag, key names, addresses and dates, never a key or its hash; the writes go through the console route (tests/public-api/public-api.test.ts)" },
  { kind: "route", id: "/vendor/domain", reason: "Situs Klinik (0426): console page of KlinikMu staff, no tenant context; clinic_vendor has no table privilege; vendor_console_domain_list behind vendor_console_guard returns domain names, states, reasons and dates; the write goes through the console route (tests/public/site-domains.test.ts)" },
  { kind: "route", id: "/vendor/pemulihan", reason: "Pemulihan Akses (0415): platform page, no tenant context; vendor_console_recovery_list behind vendor_console_guard returns names of the requests, never an e-mail address or a hash (tests/auth/platform-recovery.test.ts)" },
  { kind: "route", id: "/vendor/pemulihan/ajukan", reason: "Ajukan Pemulihan Akses (0415): the same reader; the write goes through the console route, where the database decides who may (tests/auth/platform-recovery.test.ts)" },
  { kind: "route", id: "/vendor/pulihkan", reason: "recovery link page of the team (/vendor/pulihkan#<token>, 0415): renders no data itself; its client component posts the token to the console's sessionless recovery-lookup and recovery-use (tests/auth/platform-recovery.test.ts, tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/vendor/undangan", reason: "Tim Vendor invitation link page (/vendor/undangan#<token>, HYG-AUDIT-69): before any vendor staff or clinic membership; its client component posts the token to the console's staff-invite-lookup, which returns only the invited name, email and vendor roles for a valid token (tests/vendor/team.test.ts, tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/vendor/undangan/[token]#route", reason: "old path-form Tim Vendor invitation link (HYG-AUDIT-69): GET handler with a fixed page that never reads the token; its script moves the token to the fragment form in the browser; no data (tests/auth/link-token.test.ts)" },
  { kind: "route", id: "/vendor/pengajuan-demo/baru", reason: "Catat Pengajuan Demo (0405): a form that reads no applicant and no tenant; the write runs vendor_console_demo_application_add behind vendor_guard for platform_owner and onboarding (tests/vendor/clinic-follow-up.test.ts)" },
  { kind: "route", id: "/vendor/tenant", reason: "vendor console platform page (no tenant context): clinic_vendor has no tenant-table privilege; reads, per tenant, only state, legal name, branch count, the monthly server fee in force, the go-live date, a payment status (overdue / due / paid / closed / none) and a health tone (HYG-AUDIT-11, 0152) through vendor_console_tenants behind vendor_console_guard; never staff, patient, clinical or invoice rows (tests/vendor/host.test.ts, tests/vendor/console-lists.test.ts)" },
  { kind: "route", id: "/dev/galeri", reason: "development-only component gallery, refused in production (T-012)" },
  { kind: "route", id: "/dev/bagian", reason: "development-only page-parts gallery with static sample data, refused in production (tests/isolation/dev-routes.test.ts)" },
  { kind: "route", id: "/dev/templat", reason: "development-only page-template gallery with static sample data, refused in production (T-014)" },
  { kind: "route", id: "/api/health#route", reason: "platform liveness probe (OBS-3, OBSERVABILITY.md): no DB query and no tenant data; APP_HOST only (tests/platform/health.test.ts, tests/platform/hosts.spec.ts)" },
  { kind: "route", id: "/api/health/db#route", reason: "platform database readiness probe (OBS-3, TEN-2): runs SELECT 1 only on unbound clinic_app pool, touches no tenant tables and leaks no errors; APP_HOST only (tests/platform/health.test.ts, tests/platform/hosts.spec.ts)" },
  { kind: "route", id: "/api/health/worker#route", reason: "platform worker probe (GAP-04, OBS-3): ops_health_snapshot returns platform-wide counts and ages only, no tenant id or content; details behind HEALTH_PROBE_TOKEN (tests/observability/ops-db.test.ts asserts no tenant id in the body)" },
  { kind: "route", id: "/api/health/backup#route", reason: "platform backup probe (GAP-04, OBS-4, DR-1): last backup age and WAL archiver state only, no tenant data (tests/observability/ops-db.test.ts)" },
  { kind: "route", id: "/klinikmu", reason: SITE },
  { kind: "route", id: "/klinikmu/keamanan", reason: SITE },
  { kind: "route", id: "/klinikmu/fitur", reason: SITE },
  { kind: "route", id: "/klinikmu/fitur/[area]", reason: SITE },
  { kind: "route", id: "/klinikmu/untuk-siapa", reason: SITE },
  { kind: "route", id: "/klinikmu/situs-klinik", reason: SITE },
  { kind: "route", id: "/klinikmu/biaya", reason: SITE },
  { kind: "route", id: "/klinikmu/cara-mulai", reason: SITE },
  { kind: "route", id: "/klinikmu/tentang", reason: SITE },
  { kind: "route", id: "/klinikmu/tanya-jawab", reason: SITE },
  { kind: "route", id: "/klinikmu/kontak", reason: SITE },
  { kind: "route", id: "/klinikmu/kebijakan-privasi", reason: SITE },
  { kind: "route", id: "/klinikmu/robots.txt#route", reason: `${SITE}; robots text from DEPLOY_ENV and SITE_HOST only, no database` },
  { kind: "route", id: "/klinikmu/sitemap.xml#route", reason: `${SITE}; the fixed page list on SITE_HOST, no database` },
  { kind: "route", id: "/klinikmu/ajukan-demo", reason: `${SITE}; HYG-AUDIT-94 Ajukan Demo form and thank-you state, reads no application (tests/ui/pengajuan-demo.spec.ts)` },
  { kind: "route", id: "/api/v1/site/ajukan-demo#route", reason: "HYG-AUDIT-94 Ajukan Demo endpoint on SITE_HOST only (refused on every other host, tests/platform/hosts.test.ts): writes one platform row through site_demo_application_submit on the unbound clinic_app pool and reads nothing back; the definer refuses a bound tenant context, and clinic_app and the tenant roles cannot read the applications (tests/vendor/demo-applications.test.ts cross-tenant and RLS cases)" },
  { kind: "route", id: "/vendor/pengajuan-demo", reason: "Konsol Vendor › Pengajuan Demo (HYG-AUDIT-94): platform page, no tenant context; clinic_vendor has no table privilege; vendor_console_demo_applications behind vendor_guard (platform_owner, onboarding) reads site_demo_applications only, never a tenant row (tests/vendor/demo-applications.test.ts)" },
  { kind: "route", id: "/vendor/pengajuan-demo/[id]", reason: "Konsol Vendor › Pengajuan Demo detail (HYG-AUDIT-94): one site application and its history through vendor_console_demo_application behind vendor_guard (platform_owner, onboarding); no tenant context or row, the IP hash never returned (tests/vendor/demo-applications.test.ts)" },
];

const key = (s: SurfaceRef) => `${s.kind}:${s.id}`;

export function coverageViolations(
  surfaces: readonly Surface[],
  cases: readonly SurfaceRef[],
  exempt: readonly Exemption[] = EXEMPT,
): string[] {
  const out: string[] = [];
  const surfaceKeys = new Set(surfaces.map(key));
  const caseKeys = new Set(cases.map(key));
  const exemptKeys = new Set(exempt.map(key));
  for (const s of surfaces) {
    if (!caseKeys.has(key(s)) && !exemptKeys.has(key(s))) {
      out.push(`${key(s)} (${s.file}): no cross-tenant negative test`);
    }
    if (caseKeys.has(key(s)) && exemptKeys.has(key(s))) {
      out.push(`${key(s)}: both exempt and tested; remove the exemption`);
    }
  }
  for (const c of caseKeys) if (!surfaceKeys.has(c)) out.push(`${c}: case for a surface that does not exist`);
  for (const e of exempt) {
    if (!surfaceKeys.has(key(e))) out.push(`${key(e)}: stale exemption`);
    if (!e.reason.trim()) out.push(`${key(e)}: exemption without a reason`);
  }
  return out.sort();
}
