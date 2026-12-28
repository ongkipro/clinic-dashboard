// Console writes (T-023, PR-1, DEC-033). JSON POST only (src/proxy.ts refuses anything
// else on this path), same Origin as VENDOR_URL, a vendor-surface session with verified
// TOTP; the database runs vendor_guard (role, IP allowlist, 10-minute step-up) and logs
// every outcome. The body is validated here for shape only; the database validates values.
import { cancelClinicName, changeClinicName, decideClinicName } from "../../../../../modules/vendor/tenants/names";
import { NextResponse } from "next/server";
import { SITE_PRIVACY_VERSION } from "../../../../klinikmu/_site";
import { ipHeader, vendorAuth, vendorOrigin, vendorPool } from "../../../_lib/server";
import { SESSION_HEADER } from "../../../_lib/step-up";
import { LINK_TOKEN } from "../../../../../auth/link-token";
import { AccountExistsError, PasswordPolicyError } from "../../../../../auth/server";
import { acceptMemberWithNewAccount, cancelMemberInvite, confirmMemberAccess, inviteMember, lookupMemberInvite, renewMemberInvite, setMemberRoles, setMemberState } from "../../../../../modules/vendor/team/team";
import { setChecklistItem } from "../../../../../modules/vendor/checklist/checklist";
import { addDemoApplication, clearDemoApplication, followDemoApplication, setDemoApplication, tellDemoApplication } from "../../../../../modules/vendor/demo/demo";
import {
  cancelBilling, cancelDecision, decideBilling, decideDecision, decideSlip, decideTransfer, issueBilling, noteAttempt, recordTaxInvoice, recordTransfer, requestBilling, requestDecision, setReview,
} from "../../../../../modules/vendor/billing/console";
import { exportVendorActionsCsv } from "../../../../../modules/vendor/console/audit.export";
import {
  decideVendorEvidence, saveLegalTemplate, setIpAllowlistRange, setIpEnforcement, saveVendorProfile, setVendorResidencyOpinion, submitVendorEvidence,
} from "../../../../../modules/vendor/console/console";
import { consoleHuman, consoleWithdraw } from "../../../../../modules/public-api/keys";
import { CONSOLE_STEPS, consoleDomainStep, type ConsoleStep } from "../../../../../modules/public-site/domains/db";
import { consoleWabaCheck, consoleWabaConnect, consoleWabaEnd, consoleWabaNumber } from "../../../../../modules/messaging/waba/console";
import { VENDOR_ROLES } from "../../../../../modules/vendor/schema";
import { recordIncident, saveNotice, updateNotice } from "../../../../../modules/vendor/notices/notices";
import { askRecovery, closeRecovery, decideRecovery } from "../../../../../modules/vendor/recovery/recovery";
import { lookupRecovery, RECOVERY_TOKEN, recoverWithLink, recoveryPath } from "../../../../../auth/recovery";
import { DESIGN_STEPS, setFeatureFlag, stepSiteDesign } from "../../../../../modules/vendor/site-designs/site-designs";
import { cancelLifecycle, decideLifecycle, requestClosure, requestLifecycle } from "../../../../../modules/vendor/lifecycle/lifecycle";
import { endSession as endSupportSession, extendSession, openSession } from "../../../../../modules/vendor/support/support";
import {
  addClinicNote, advanceTenant, approveOwnerInvite, cancelOwnerInvite, type ConsoleCall, createTenant, requestOwnerInvite, setClinicContact, withdrawClinicNote,
} from "../../../../../modules/vendor/tenants/tenants";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Strict Gregorian ISO-8601 within PostgreSQL timestamptz safe bounds (years 0001..9999, timezone offsets -14:00..+14:00),
// preserving full microsecond precision as canonical UTC ISO string + exact BigInt microseconds for range comparison.
const ISO_TS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(?:Z|([+-])(0\d|1[0-4]):([0-5]\d))$/;
const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, mo: number) => (mo === 2 ? (isLeapYear(y) ? 29 : 28) : mo === 4 || mo === 6 || mo === 9 || mo === 11 ? 30 : 31);
const pad = (n: number, len = 2) => String(n).padStart(len, "0");
type ParsedTs = { iso: string; wholeSecMs: number; us: number };
const isoTimestamp = (v: unknown): ParsedTs | null => {
  if (typeof v !== "string" || v.length > 40) return null;
  const m = ISO_TS.exec(v);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), h = Number(m[4]), mi = Number(m[5]), s = Number(m[6]);
  if (y < 1 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo) || h > 23 || mi > 59 || s > 59) return null;
  if (m[9] === "14" && m[10] !== "00") return null;
  const us = Number((m[7] ?? "").padEnd(6, "0"));
  const offMin = m[8] ? (m[8] === "+" ? 1 : -1) * (Number(m[9]) * 60 + Number(m[10])) : 0;
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(h, mi, s, 0);
  const wholeSecMs = dt.getTime() - offMin * 60_000;
  if (!Number.isFinite(wholeSecMs)) return null;
  const utc = new Date(wholeSecMs);
  const uy = utc.getUTCFullYear();
  if (uy < 1 || uy > 9999) return null;
  const frac = us === 0 ? "" : `.${pad(us, 6)}`;
  const iso = `${pad(uy, 4)}-${pad(utc.getUTCMonth() + 1)}-${pad(utc.getUTCDate())}T${pad(utc.getUTCHours())}:${pad(utc.getUTCMinutes())}:${pad(utc.getUTCSeconds())}${frac}Z`;
  return { iso, wholeSecMs, us };
};
const str = (v: unknown, max = 254) => (typeof v === "string" && v.length <= max ? v : "");
// An optional text that is present but not a text, or too long: refused, never read as "nothing written".
const bad = (v: unknown, max: number) => v !== undefined && v !== null && str(v, max) !== v;
const uuid = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
// HTTP OWS (RFC 9110): space (0x20) and horizontal tab (0x09) only; rejects NBSP, newlines, empty or duplicate params.
const EXACT_JSON_CT = /^[ \t]*application\/json(?:[ \t]*;[ \t]*charset=utf-8)?[ \t]*$/i;
const isExactJsonContentType = (ct: string | null) => ct !== null && EXACT_JSON_CT.test(ct);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const INT4 = 2_147_483_647;
// A real calendar day, else null (the database then refuses the row and logs it).
const day = (v: unknown) => (typeof v === "string" && DATE.test(v) && isoTimestamp(`${v}T00:00:00Z`) ? v : null);
// Round 2 (REVIEW-W12 n3): a malformed list is refused, never trimmed into a different one.
const list = (v: unknown, most: number, max: number) => (Array.isArray(v) && v.length <= most && v.every((x) => typeof x === "string" && x.length <= max) ? (v as string[]) : null);
const int = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) ? v : -1);
const PROFILE_FIELDS = ["legal_name", "nib", "pse_number", "npwp", "meta_business_id", "website", "privacy_url", "support_email", "support_phone"] as const;
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

// The longest text is a legal template (50,000 characters, up to 200 KB). Counted while reading, as nobody is signed in yet for the link
// actions and a length header may be missing; a longer body reads as no body.
const MAX_BODY = 256 * 1024;
async function readJson(request: Request): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const part of request.body ?? []) {
      if ((size += part.byteLength) > MAX_BODY) return null; // leaving the loop cancels the rest
      parts.push(part);
    }
    return JSON.parse(new TextDecoder().decode(Buffer.concat(parts)));
  } catch {
    return null;
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ action: string }> }) {
  if (request.headers.get("origin") !== vendorOrigin()) return json({ ok: false, code: "ERR_FORBIDDEN" }, 403);
  if (!isExactJsonContentType(request.headers.get("content-type"))) return json({ ok: false, code: "ERR_UNSUPPORTED_MEDIA_TYPE" }, 415);
  const { action } = await params;
  // Accepting a Tim Vendor invitation (DEC-036) is the one action without a session: the
  // token names the invitation; a new account for the invited email is created with the
  // IAM-1 policy and removed again when accepting is refused.
  // HYG-AUDIT-69: the invitation page (/vendor/undangan#<token>) posts the token from the link's fragment here to show the invited
  // name, email and roles; the same token-only rule as accepting. Nothing here logs or returns the token.
  if (action === "staff-invite-lookup") {
    const raw = (await readJson(request)) as unknown;
    const token = raw && typeof raw === "object" && !Array.isArray(raw) ? str((raw as Record<string, unknown>).token, 64) : "";
    const info = LINK_TOKEN.test(token) ? await lookupMemberInvite(await vendorPool(), token) : null;
    return info
      ? json({ ok: true, name: info.name, email: info.email, roles: info.roles, invitedBy: info.invitedBy, expiresAt: info.expiresAt })
      : json({ ok: false, code: "ERR_NOT_FOUND" }, 404);
  }
  if (action === "staff-invite-accept") {
    const raw = (await readJson(request)) as unknown;
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    const token = str(body?.token, 64);
    const password = str(body?.password, 128);
    if (!LINK_TOKEN.test(token) || !password) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
    try {
      const r = await acceptMemberWithNewAccount(await vendorPool(), await vendorAuth(), token, password);
      return r.ok ? json({ ok: true }) : json({ ok: false, code: "ERR_NOT_FOUND" }, 404);
    } catch (e) {
      if (e instanceof PasswordPolicyError) return json({ ok: false, code: "PASSWORD_POLICY", message: e.message }, 400);
      if (e instanceof AccountExistsError) return json({ ok: false, code: "INVITE_REFUSED" }, 409);
      throw e;
    }
  }
  // The recovery link of a person of the team (/vendor/pulihkan#<token>, 0415): the same token-only rule. Every unusable link has one answer.
  if (action === "recovery-lookup" || action === "recovery-use") {
    const raw = (await readJson(request)) as unknown;
    const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
    const token = str(body?.token, 64);
    if (!RECOVERY_TOKEN.test(token)) return json({ ok: false, code: "ERR_NOT_FOUND" }, 404);
    if (action === "recovery-lookup") {
      const info = await lookupRecovery(await vendorPool(), token, "vendor");
      return info ? json({ ok: true, name: info.displayName, email: info.email }) : json({ ok: false, code: "ERR_NOT_FOUND" }, 404);
    }
    const password = str(body?.password, 128);
    if (!password) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
    const out = await recoverWithLink(await vendorPool(), await vendorAuth(), token, password, "vendor");
    if (out === "ok") return json({ ok: true });
    return out === "gone" ? json({ ok: false, code: "ERR_NOT_FOUND" }, 404) : json({ ok: false, code: "PASSWORD_POLICY", message: out.policy }, 400);
  }
  const s = await (await vendorAuth()).checkSession(request.headers);
  if (s.gate !== "ok") return json({ ok: false, code: "ERR_UNAUTHENTICATED" }, 401);
  // Drawn for another sign-in (a second tab signed in since): refused before the body is read, so nothing runs with this person's rights and name.
  const page = request.headers.get(SESSION_HEADER);
  if (page !== null && page !== s.sessionId) return json({ ok: false, code: "ERR_FORBIDDEN", reason: "other_session" }, 403);
  const c: ConsoleCall = { token: s.token, ip: request.headers.get(ipHeader()) ?? "" };
  const body = (await readJson(request)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
  const db = await vendorPool();
  let r;
  switch (action) {
    case "tenant-create":
      // An application that is named must be one: never a clinic without its link.
      if (body.demoId !== undefined && !uuid(body.demoId)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await createTenant(db, c, {
        legalName: str(body.legalName, 160), sak: str(body.sak, 8) as "emkm", branchCode: str(body.branchCode, 8),
        branchName: str(body.branchName, 120), timezone: str(body.timezone, 32) as "Asia/Jakarta",
        ownerName: str(body.ownerName, 120), ownerEmail: str(body.ownerEmail),
      }, uuid(body.demoId));
      break;
    case "clinic-contact-set":
      // `seen`: when the contact the form showed was saved, null when it showed none.
      if (bad(body.whatsapp, 20) || bad(body.email, 254) || (body.seen !== null && !isoTimestamp(body.seen))) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await setClinicContact(db, c, uuid(body.tenantId), { name: str(body.name, 120), position: str(body.position, 60), whatsapp: str(body.whatsapp, 20), email: str(body.email) }, isoTimestamp(body.seen)?.iso ?? null);
      break;
    // A text that is not one, or too long, is refused, never cut (str() would make it empty, which the database refuses).
    case "clinic-note-add":
      r = await addClinicNote(db, c, uuid(body.tenantId), str(body.key, 128), str(body.body, 500));
      break;
    case "clinic-name-change":
      r = await changeClinicName(db, c, uuid(body.tenantId), str(body.seen, 200), str(body.name, 160), str(body.reason, 500));
      break;
    case "clinic-name-decide":
      if (typeof body.approve !== "boolean" || bad(body.reason, 500)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideClinicName(db, c, uuid(body.changeId), body.approve, str(body.reason, 500));
      break;
    case "clinic-name-cancel":
      r = await cancelClinicName(db, c, uuid(body.changeId));
      break;
    case "clinic-note-withdraw":
      r = await withdrawClinicNote(db, c, uuid(body.noteId));
      break;
    // A malformed id goes to the database as NULL: the guard runs (and logs) as for any
    // other refusal, then the function refuses not-found.
    case "owner-invite": {
      r = await requestOwnerInvite(db, c, uuid(body.tenantId), str(body.ownerName, 120), str(body.ownerEmail));
      break;
    }
    case "owner-invite-approve": {
      r = await approveOwnerInvite(db, c, uuid(body.invitationId));
      // The link is shown once, to the approver and never to who asked for it (DEC-033); never logged or stored.
      if (r.ok) return json({ ok: true, link: `${process.env.APP_URL ?? ""}/undangan#${r.data.token}` });
      break;
    }
    case "owner-invite-cancel": {
      r = await cancelOwnerInvite(db, c, uuid(body.invitationId));
      break;
    }
    case "tenant-advance": {
      r = await advanceTenant(db, c, uuid(body.tenantId), str(body.to, 16), str(body.reason, 500));
      break;
    }
    case "checklist-set": {
      // Konsol Vendor › Onboarding (UX-41, PR-59): one item's status, note and owner. A malformed
      // branch or owner id is refused here; the database validates the item, status and roles.
      // Absent means missing, null or ""; any other value must be a UUID (review round 1: false or 0
      // must not read as "tenant level" or "no owner").
      const absent = (v: unknown) => v === undefined || v === null || v === "";
      const branch = absent(body.branchId) ? null : uuid(body.branchId);
      const owner = absent(body.ownerId) ? null : uuid(body.ownerId);
      if ((!absent(body.branchId) && !branch) || (!absent(body.ownerId) && !owner) || (!absent(body.seen) && !isoTimestamp(body.seen))) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await setChecklistItem(db, c, uuid(body.tenantId), { branchId: branch, item: str(body.item, 32), status: str(body.status, 16), note: str(body.note, 500), ownerId: owner, seen: absent(body.seen) ? null : isoTimestamp(body.seen)!.iso });
      break;
    }
    case "session-end": {
      // Profil & Keamanan › Sesi Aktif on the vendor host: one of this account's other
      // vendor sessions (endOwnSession refuses the current one and anyone else's).
      const id = uuid(body.sessionId);
      if (!id) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      const ended = await (await vendorAuth()).endOwnSession(request.headers, id);
      return ended ? json({ ok: true }) : json({ ok: false, code: "ERR_NOT_FOUND" }, 404);
    }
    // Konsol Vendor › Tagihan Server (UX-43; T-103; Panel 2 option A). Shape only here; the database restricts the kinds, binds the tenant
    // from the stored row, enforces requester ≠ approver and never applies a request (no process does yet).
    case "billing-request": {
      const kind = str(body.kind, 32);
      const amount = typeof body.amountRupiah === "number" && Number.isSafeInteger(body.amountRupiah) ? body.amountRupiah : -1;
      if (kind === "server_fee_change") {
        r = await requestBilling(db, c, uuid(body.tenantId), { kind, amountRupiah: amount, effectiveMonth: str(body.effectiveMonth, 7) }, str(body.reason, 500));
      } else if (kind === "invoice_waiver") {
        r = await requestBilling(db, c, uuid(body.tenantId), { kind, invoiceId: uuid(body.invoiceId) ?? "", amountRupiah: amount }, str(body.reason, 500));
      } else {
        return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      }
      break;
    }
    case "billing-decide":
      if (typeof body.approve !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideBilling(db, c, uuid(body.requestId), body.approve, str(body.reason, 500));
      break;
    case "billing-cancel":
      r = await cancelBilling(db, c, uuid(body.requestId));
      break;
    case "billing-issue":
      r = await issueBilling(db, c, uuid(body.tenantId));
      break;
    case "billing-note":
      r = await noteAttempt(db, c, uuid(body.attemptId), str(body.evidenceRef, 120), str(body.reason, 500));
      break;
    case "billing-review-set": {
      const close = typeof body.close === "boolean" ? body.close : null; // null: the database refuses it, after the rights and with a line in the vendor log
      const seen = int(body.seen);
      r = await setReview(db, c, uuid(body.id), close, seen >= 0 && seen <= INT4 ? seen : null, str(body.reason, 500));
      break;
    }
    // 0331 Pajak & Rekening: one of the six billing values, asked by one person and put in force by another platform owner.
    case "billing-decision-request": {
      const payload = body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) && JSON.stringify(body.payload).length <= 1000 ? body.payload : null;
      if (!payload) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await requestDecision(db, c, { kind: str(body.kind, 32), payload, evidence: str(body.evidence, 200), responsible: str(body.responsible, 120) || null,
        responsibleOn: day(body.responsibleOn), effectiveFrom: day(body.effectiveFrom), reason: str(body.reason, 500) });
      break;
    }
    case "billing-decision-decide":
      if (typeof body.approve !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideDecision(db, c, uuid(body.id), body.approve, str(body.reason, 500));
      break;
    case "billing-decision-cancel":
      r = await cancelDecision(db, c, uuid(body.id));
      break;
    // 0331 bank transfer (recorded by vendor finance, confirmed by another person), the Coretax tax invoice number, the clinic's PPh 23 slip.
    case "billing-transfer-record": {
      const amount = int(body.amountRupiah);
      r = await recordTransfer(db, c, { invoiceId: uuid(body.invoiceId), key: str(body.key, 128), receivedOn: day(body.receivedOn), amount: amount > 0 && amount <= INT4 ? amount : null,
        sender: str(body.sender, 120), reference: str(body.reference, 80) });
      break;
    }
    case "billing-transfer-decide":
      if (typeof body.approve !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideTransfer(db, c, uuid(body.id), body.approve, str(body.reason, 500));
      break;
    case "billing-tax-invoice":
      r = await recordTaxInvoice(db, c, uuid(body.invoiceId), str(body.number, 40), day(body.issuedOn));
      break;
    case "billing-slip-decide":
      if (typeof body.approve !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideSlip(db, c, uuid(body.id), body.approve, str(body.reason, 500));
      break;
    case "staff-invite": {
      const roles = list(body.roles, 5, 32);
      if (!roles) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await inviteMember(db, c, str(body.email), str(body.name, 120), roles);
      if (r.ok) return json({ ok: true, link: `${vendorOrigin()}/vendor/undangan#${r.data.token}` });
      break;
    }
    case "staff-invite-renew":
      r = await renewMemberInvite(db, c, uuid(body.invitationId));
      if (r.ok) return json({ ok: true, name: r.data.name, email: r.data.email, link: `${vendorOrigin()}/vendor/undangan#${r.data.token}` });
      break;
    case "staff-invite-cancel":
      r = await cancelMemberInvite(db, c, uuid(body.invitationId));
      break;
    case "staff-state":
      r = await setMemberState(db, c, uuid(body.staffId), str(body.state, 16));
      break;
    // HYG-AUDIT-50 (0166): Ubah Peran (the full role list; the database checks the roles, self-change and the last platform owner).
    case "staff-roles": {
      const roles = list(body.roles, 5, 32);
      const expected = list(body.expectedRoles, 5, 32);
      if (!roles || !expected) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await setMemberRoles(db, c, uuid(body.staffId), roles, expected);
      break;
    }
    // 0400: another platform owner confirms that a member still needs these roles.
    case "staff-review": {
      const expected = Array.isArray(body.expectedRoles) && body.expectedRoles.length <= 5 && body.expectedRoles.every((x) => typeof x === "string" && x.length <= 32) ? (body.expectedRoles as string[]) : null;
      if (!expected) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await confirmMemberAccess(db, c, uuid(body.staffId), expected);
      break;
    }
    // 0415 Pemulihan Akses: asked by one person, approved by another Pemilik Platform; the link is in that answer only.
    case "recovery-ask":
      if (bad(body.note, 300)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await askRecovery(db, c, { requestId: uuid(body.requestId), tenantId: uuid(body.tenantId), staffId: uuid(body.staffId), vendorStaffId: uuid(body.vendorStaffId),
        reached: str(body.reached, 16), met: str(body.met, 16), nameOk: body.nameOk === true, note: str(body.note, 300) });
      break;
    case "recovery-decide":
      if (typeof body.approve !== "boolean" || bad(body.reason, 300)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideRecovery(db, c, uuid(body.id), body.approve, str(body.reason, 300));
      if (r.ok && r.data.token) return json({ ok: true, link: r.data.vendor ? `${vendorOrigin()}/vendor/pulihkan#${r.data.token}` : `${process.env.APP_URL ?? ""}${recoveryPath(r.data.token)}` });
      break;
    case "recovery-cancel":
    case "recovery-review":
      r = await closeRecovery(db, c, uuid(body.id), action === "recovery-review");
      break;
    // 0426 Domain Klinik: a step taken by hand at Cloudflare, the second person's confirmation, look again, stop.
    case "domain-step": {
      const step = str(body.step, 16) as ConsoleStep, scope = body.scope === "all" || body.scope === "turnstile" ? body.scope : null;
      if (!CONSOLE_STEPS.includes(step) || bad(body.reason, 300)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await consoleDomainStep(db, c, uuid(body.id), step, scope, str(body.reason, 300) || null);
      break;
    }
    // VW-3 WhatsApp of a clinic: the account by the code of Meta's signup, a number, a look at the state, the end. Shape only here.
    case "waba-connect":
      if (!str(body.code, 2000) || !uuid(body.key)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await consoleWabaConnect(db, c, uuid(body.tenantId), String(body.key), str(body.code, 2000));
      break;
    case "waba-number": {
      const branch = body.branchId === null ? null : uuid(body.branchId);
      if (!uuid(body.key) || (body.branchId !== null && !branch) || typeof body.coexistence !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      if (!/^\+628\d{7,12}$/.test(str(body.phone, 20))) return json({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_whatsapp" }, 400);
      r = await consoleWabaNumber(db, c, uuid(body.tenantId), String(body.key), { phoneNumber: str(body.phone, 20), phoneNumberId: str(body.phoneNumberId, 32), branchId: branch, isCoexistence: body.coexistence });
      break;
    }
    case "waba-check":
      r = await consoleWabaCheck(db, c, uuid(body.tenantId));
      break;
    case "waba-end":
      r = await consoleWabaEnd(db, c, uuid(body.tenantId), str(body.reason, 300));
      break;
    // 0431 Sambungan API: the addresses entered in our Turnstile widget (none: writing stops), and withdrawing a clinic's key.
    case "api-human": {
      const hosts = list(body.hosts, 5, 253), noted = body.seen !== undefined && body.seen !== null; // null: nothing was noted yet
      if (!hosts || (noted && !isoTimestamp(body.seen))) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await consoleHuman(db, c, uuid(body.tenant), hosts, hosts.length > 0 ? int(body.slot) : null, noted ? isoTimestamp(body.seen)!.iso : null);
      break;
    }
    case "api-key-withdraw":
      if (bad(body.reason, 300)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await consoleWithdraw(db, c, uuid(body.id), str(body.reason, 300));
      break;
    // 0399 Gangguan & Pengumuman. A time or list that is present but malformed is refused here, never read as "not filled in".
    case "notice-save":
    case "notice-update":
    case "notice-incident": {
      const absent = (v: unknown) => v === undefined || v === null || v === "";
      const time = (v: unknown) => (absent(v) ? null : (isoTimestamp(v)?.iso ?? undefined));
      const list = (v: unknown, ok: (x: unknown) => boolean) => (Array.isArray(v) && v.length <= 200 && v.every(ok) ? (v as string[]) : undefined);
      const bad = () => json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      const id = absent(body.id) ? null : uuid(body.id);
      if (!absent(body.id) && !id) return bad();
      const version = int(body.version), full = (v: unknown, max: number) => absent(v) || str(v, max) === v; // a longer text is refused, never dropped
      if (action === "notice-save") {
        const startsAt = time(body.startsAt), endsAt = time(body.endsAt);
        const clinics = list(body.clinics, (x) => uuid(x) !== null), parts = list(body.parts, (x) => typeof x === "string" && x.length <= 20);
        if (startsAt === undefined || endsAt === undefined || !clinics || !parts) return bad();
        if (!full(body.title, 200)) return json({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_notice_title" }, 400);
        if (!full(body.body, 2000)) return json({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_notice_body" }, 400);
        r = await saveNotice(db, c, { id, key: str(body.key, 128), version, kind: str(body.kind, 16), title: str(body.title, 200), body: str(body.body, 2000), audience: str(body.audience, 8), clinics, parts, startsAt, endsAt });
      } else if (action === "notice-update") {
        const endsAt = time(body.endsAt);
        if (endsAt === undefined) return bad();
        if (!full(body.body, 2000)) return json({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_notice_update" }, 400);
        r = await updateNotice(db, c, id, version, str(body.state, 20), str(body.body, 2000), endsAt);
      } else {
        const knownAt = time(body.knownAt), toldAt = time(body.toldAt);
        if (typeof body.personal !== "boolean" || knownAt === undefined || toldAt === undefined || !full(body.toldTo, 400)) return bad();
        r = await recordIncident(db, c, id, version, { personal: body.personal, knownAt, toldAt, toldHow: str(body.toldHow, 16) || null, toldTo: str(body.toldTo, 400) || null });
      }
      break;
    }
    case "template-save": {
      if (body.activate !== undefined && typeof body.activate !== "boolean") {
        return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      }
      r = await saveLegalTemplate(db, c, {
        kind: str(body.kind, 40),
        body: str(body.body, 50_000),
        activate: Boolean(body.activate),
      });
      break;
    }
    // G-28 Profil Vendor (UX-34, PR-55). Shape only; the database validates each value and writes vendor_profile_changes.
    case "profile-save": {
      const raw = body.fields && typeof body.fields === "object" && !Array.isArray(body.fields) ? (body.fields as Record<string, unknown>) : null;
      if (!raw || Object.keys(raw).some((k) => !(PROFILE_FIELDS as readonly string[]).includes(k) || typeof raw[k] !== "string" || bad(raw[k], 200))) {
        return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      }
      const fields = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, str(v, 200)]));
      let storage: { kind: string; provider: string; region: string; country: string }[] | null = null;
      if (body.storage !== undefined && body.storage !== null) {
        if (!Array.isArray(body.storage) || body.storage.length > 10) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
        storage = body.storage.map((l: unknown) => {
          const o = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
          return { kind: str(o.kind, 32), provider: str(o.provider, 60), region: str(o.region, 60), country: str(o.country, 2) };
        });
      }
      r = await saveVendorProfile(db, c, { fields, storage, reason: str(body.reason, 500) });
      break;
    }
    case "residency-opinion-set": {
      r = await setVendorResidencyOpinion(db, c, {
        ref: str(body.ref, 80), date: day(body.date), outcome: str(body.outcome, 16), sha256: str(body.sha256, 64), reason: str(body.reason, 500),
      });
      break;
    }
    // A-19 PR-97 vendor-level evidence: submit (platform owner), then approve / reject by another platform owner, or revoke.
    case "evidence-submit": {
      const until = body.validUntil === undefined || body.validUntil === null || body.validUntil === "" ? null : str(body.validUntil, 10);
      if ((until !== null && !day(until)) || !SHA256.test(str(body.sha256, 64))) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await submitVendorEvidence(db, c, { obligation: str(body.obligation, 64), sha256: str(body.sha256, 64), validUntil: until });
      break;
    }
    // A-01 DEC-042: the console IP allowlist enforcement switch (platform owner; on refuses a self-lockout).
    case "ip-enforcement-set":
      if (typeof body.on !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await setIpEnforcement(db, c, body.on, str(body.reason, 500));
      break;
    // HYG-AUDIT-50 (0166): add or remove one console IP range (the database validates the CIDR and refuses a self-lockout).
    case "ip-allowlist-set":
      if (typeof body.add !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await setIpAllowlistRange(db, c, str(body.cidr, 49), str(body.label, 80), body.add);
      break;
    case "evidence-decide":
      r = await decideVendorEvidence(db, c, { obligation: str(body.obligation, 64), sha256: str(body.sha256, 64), decision: str(body.decision, 16), reason: str(body.reason, 500) });
      break;
    // G-03 Sesi Dukungan (PR-53, UX-44): the three existing support-session entry points (opener-only extend and end).
    case "support-open": {
      const scope = body.scope === undefined ? [] : list(body.scope, 40, 64);
      if (!scope) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await openSession(db, c, { tenantId: uuid(body.tenantId), purpose: str(body.purpose, 500), scope, minutes: int(body.minutes) });
      break;
    }
    case "support-extend":
      r = await extendSession(db, c, uuid(body.sessionId), str(body.reason, 500), int(body.minutes));
      break;
    case "support-end":
      r = await endSupportSession(db, c, uuid(body.sessionId));
      break;
    // G-04 Siklus Hidup (PR-56/57): request → another platform owner decides; a worker on clinic_executor applies it.
    case "lifecycle-request":
      r = await requestLifecycle(db, c, uuid(body.tenantId), str(body.kind, 16), str(body.reason, 500));
      break;
    case "closure-request":
      if (bad(body.noExport, 500)) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await requestClosure(db, c, uuid(body.tenantId), { reason: str(body.reason, 500), noExport: str(body.noExport, 500), toldBy: str(body.toldBy, 16) || null, toldOn: day(body.toldOn) });
      break;
    case "lifecycle-decide":
      if (typeof body.approve !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await decideLifecycle(db, c, uuid(body.requestId), body.approve, str(body.reason, 500));
      break;
    case "lifecycle-cancel":
      r = await cancelLifecycle(db, c, uuid(body.requestId));
      break;
    // HYG-AUDIT-94 Pengajuan Demo: a state change and/or a note on one site application (platform owner, onboarding).
    // A note that is not text or longer than the form's 1,000 is refused here, never dropped (str() would make it no note).
    case "demo-application-set":
      if (body.note !== undefined && str(body.note, 1000) !== body.note) return json({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_input" }, 400);
      r = await setDemoApplication(db, c, uuid(body.id), str(body.state, 16), str(body.expected, 16), str(body.note, 1000));
      break;
    case "demo-application-add":
      if (bad(body.email, 254) || bad(body.system, 120) || bad(body.notes, 1000) || (body.followUpOn && !day(body.followUpOn))) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await addDemoApplication(db, c, str(body.key, 128), {
        clinic: str(body.clinic, 120), city: str(body.city, 80), branches: str(body.branches, 4), name: str(body.name, 120), role: str(body.role, 16), whatsapp: str(body.whatsapp, 20),
        email: str(body.email), system: str(body.system, 120), notes: str(body.notes, 1000), channel: str(body.channel, 16), agreedOn: day(body.agreedOn), followUpOn: day(body.followUpOn),
      }, SITE_PRIVACY_VERSION);
      break;
    // Empty takes the date or the person away; anything else must be a day or an id.
    case "demo-application-follow": {
      const [on, who, seenOn, seenBy] = [body.followUpOn || null, body.assignedTo || null, body.seenOn ?? null, body.seenBy ?? null];
      if ((on && !day(on)) || (who && !uuid(who)) || body.seenOn === undefined || (seenOn !== null && !day(seenOn)) || (seenBy !== null && !uuid(seenBy))) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await followDemoApplication(db, c, uuid(body.id), day(on), uuid(who), { on: day(seenOn), by: uuid(seenBy) });
      break;
    }
    case "demo-application-clear":
      r = await clearDemoApplication(db, c, uuid(body.id), str(body.expected, 16));
      break;
    case "flag-set":
      if (typeof body.on !== "boolean") return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await setFeatureFlag(db, c, { tenant: uuid(body.tenant), key: str(body.key, 49), on: body.on, decision: str(body.decision, 12), reason: str(body.reason, 300) });
      break;
    case "site-design-step": {
      const step = DESIGN_STEPS.find((x) => x === body.step);
      if (!step) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      r = await stepSiteDesign(db, c, uuid(body.tenant), step, { design: str(body.design, 40), decision: str(body.decision, 12), reason: str(body.reason, 300) });
      break;
    }
    case "demo-application-told":
      r = await tellDemoApplication(db, c, uuid(body.id), str(body.phase, 8), str(body.channel, 16), str(body.expected, 16));
      break;
    case "audit-export": {
      const absent = (v: unknown) => v === undefined || v === null || v === "";
      const tenant = absent(body.tenantId) ? null : uuid(body.tenantId);
      if (!absent(body.tenantId) && !tenant) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      const from = absent(body.from) ? null : isoTimestamp(body.from);
      const to = absent(body.to) ? null : isoTimestamp(body.to);
      if ((!absent(body.from) && !from) || (!absent(body.to) && !to)) {
        return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      }
      if (from && to && (from.wholeSecMs > to.wholeSecMs || (from.wholeSecMs === to.wholeSecMs && from.us > to.us))) {
        return json({ ok: false, code: "ERR_INVALID_INPUT", reason: "invalid_range" }, 400);
      }
      const staffId = absent(body.staffId) ? null : uuid(body.staffId);
      const role = absent(body.role) ? null : VENDOR_ROLES.find((r) => r === body.role);
      const outcome = absent(body.outcome) ? null : body.outcome === "success" || body.outcome === "denied" ? body.outcome : undefined;
      if ((!absent(body.staffId) && !staffId) || role === undefined || outcome === undefined) return json({ ok: false, code: "ERR_INVALID_INPUT" }, 400);
      const exp = await exportVendorActionsCsv(db, c, { tenantId: tenant, from: from?.iso ?? null, to: to?.iso ?? null, role, outcome, staffId });
      if (!exp.ok) {
        const status =
          exp.code === "ERR_RATE_LIMITED"
            ? 429
            : exp.code === "ERR_LIMIT_EXCEEDED"
              ? 422
              : exp.code === "ERR_NOT_FOUND"
                ? 404
                : exp.code === "ERR_FORBIDDEN"
                  ? 403
                  : 400;
        return json({ ok: false, code: exp.code, reason: exp.reason }, status);
      }
      return new NextResponse(exp.data.csv, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="catatan-aktivitas.csv"',
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }
    default:
      return json({ ok: false, code: "ERR_NOT_FOUND" }, 404);
  }
  if (!r.ok) return json({ ok: false, code: r.code, reason: r.reason, ...("blocker" in r && r.blocker ? { blocker: r.blocker } : {}) }, r.code === "ERR_INVALID_INPUT" ? 400 : r.code === "ERR_NOT_FOUND" ? 404 : r.code === "ERR_FORBIDDEN" ? 403 : 409);
  return json({ ok: true, ...(r.data as object), r: undefined });
}
