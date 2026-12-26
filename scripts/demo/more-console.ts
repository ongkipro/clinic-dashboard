// The console of the KlinikMu team in the demo: four more made-up clinics in different states, their bills, the demo requests, notices, support sessions
// and account recoveries of the last eight weeks. Every step is the console's own command by a person with the right role, on the clock of the seed.
// The app has no trial state: a clinic is being created, prepared, live or suspended. No link, token or password leaves this file: an invitation that is
// accepted is accepted here, any other token is dropped.
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Role } from "../../src/auth/policy.ts";
import { decideEvidence, uploadEvidence } from "../../src/modules/compliance/compliance.ts";
import { createBranch } from "../../src/modules/org/branches/branches.ts";
import { invite } from "../../src/modules/org/staff/staff.ts";
import { DEFAULT_LEGAL_TEMPLATES } from "../../src/modules/public-site/legal-templates.ts";
import { applyApprovedRequests, runBillingDaily } from "../../src/modules/vendor/billing/billing.ts";
import { billingDetail, decideBilling, decideDecision, decideTransfer, issueBilling, recordTransfer, requestBilling, requestDecision } from "../../src/modules/vendor/billing/console.ts";
import { checklist, OPTIONAL_ITEMS, setChecklistItem } from "../../src/modules/vendor/checklist/checklist.ts";
import { decideVendorEvidence, saveLegalTemplate, submitVendorEvidence } from "../../src/modules/vendor/console/console.ts";
import { addDemoApplication, demoApplication, followDemoApplication, setDemoApplication } from "../../src/modules/vendor/demo/demo.ts";
import { decideLifecycle, requestLifecycle, runLifecycleExecutor } from "../../src/modules/vendor/lifecycle/lifecycle.ts";
import { recordIncident, saveNotice, updateNotice } from "../../src/modules/vendor/notices/notices.ts";
import { askRecovery, decideRecovery } from "../../src/modules/vendor/recovery/recovery.ts";
import { decideScope } from "../../src/modules/vendor/support/scope.ts";
import { endSession, expireSessions, openSession } from "../../src/modules/vendor/support/support.ts";
import { confirmMemberAccess, inviteMember, listTeam } from "../../src/modules/vendor/team/team.ts";
import { addClinicNote, advanceTenant, approveOwnerInvite, type ConsoleCall, createTenant, setClinicContact } from "../../src/modules/vendor/tenants/tenants.ts";
import text from "./content/more-console.json";
import { key, type timeline, wib } from "./life.ts";

type Caller = () => Promise<ConsoleCall>;
type Person = { tenantId: string; accountId: string; staffId: string };
export type ConsoleSide = {
  pool: pg.Pool; // clinic_vendor
  owner: pg.Pool; // the jobs of the worker (clinic_executor in production)
  team: { owner: Caller; onboarding: Caller; support: Caller };
  /** Takes the invitation of a new member of the team with a new account and an authenticator. */
  join(token: string, email: string): Promise<Caller>;
  /** Takes the invitation of an Owner, or of a member of staff, with a new account. */
  accept(token: string, kind: "owner" | "staff"): Promise<Person>;
  inClinic<R>(p: Person, role: Role, branchId: string | undefined, fn: (db: pg.PoolClient) => Promise<R>): Promise<R>;
  own: Person;
  day(n: number): string;
  days: number;
  realNow(): number;
  pdf(title: string): Buffer;
  sha256(b: Buffer | string): string;
};
type Answer<T> = { ok: true; data: T } | { ok: false; code: string; reason?: string; blocker?: string };
type Clinic = { legalName: string; sak: string; owner: string; ownerEmail: string; branches: { code: string; name: string }[]; contact: { name: string; position: string; whatsapp: string; email: string };
  notes: { day: number; body: string }[]; head?: { name: string; email: string; phone: string }; checklist?: Record<string, string>; open?: Record<string, string> };

const PAPERS = ["clinical_authority_matrix", "sop_waste", "appointment_responsible_person", "appointment_pharmacist"];
const OWNER_PAPERS = ["sop_downtime", "sop_incident"];
const PRIVACY_VERSION = "2026-12-25"; // SITE_PRIVACY_VERSION of the site
const HOUR = 3_600_000;

export function planMoreConsole(s: ConsoleSide, t: ReturnType<typeof timeline>) {
  const must = async <T>(what: string, r: Promise<Answer<T>>): Promise<T> => {
    const x = await r;
    if (!x.ok) throw new Error(`demo seed console, ${what}: ${x.code} (${x.reason ?? ""}${x.blocker ? `, ${x.blocker}` : ""})`);
    return x.data;
  };
  const { owner: po, onboarding: onb, support } = s.team;
  const db = s.pool;
  /** At an hour of a day; nothing after the moment of seeding. */
  const at = (n: number, hhmm: string, run: () => Promise<void>) => {
    if (wib(s.day(n), hhmm) <= s.realNow() - 60_000) t.plan(wib(s.day(n), hhmm), run);
  };
  let second: Caller; // the other Pemilik Platform: whoever asks never approves
  const clinics = new Map<string, Person>([["own", s.own]]);
  const demos = new Map<string, string>();
  const id = (k: string) => clinics.get(k)!.tenantId;

  // ── The team, its papers and texts ──
  const first = -s.days;
  at(first, "08:10", async () => {
    const { token } = await must("invite", inviteMember(db, await po(), text.team.second.email, text.team.second.name, text.team.second.roles));
    second = await s.join(token, text.team.second.email);
    for (const [kind, body] of [...Object.entries(DEFAULT_LEGAL_TEMPLATES), ["perjanjian-pengolahan-data", text.agreement]]) await must("template", saveLegalTemplate(db, await po(), { kind, body, activate: true }));
    const papers = { vendor_processor_agreement_template: s.sha256(text.agreement), vendor_pse: s.sha256(s.pdf("Tanda daftar PSE (contoh)")), vendor_meta_business: s.sha256(s.pdf("Verifikasi bisnis (contoh)")) };
    for (const [obligation, sha256] of Object.entries(papers)) {
      await must("evidence", submitVendorEvidence(db, await po(), { obligation, sha256, validUntil: s.day(300) }));
      await must("evidence", decideVendorEvidence(db, await second(), { obligation, sha256, decision: "approved", reason: "" }));
    }
  });
  at(-1, "10:40", async () => void (await must("evidence", submitVendorEvidence(db, await po(), { obligation: "vendor_satusehat_registration", sha256: s.sha256(s.pdf("Pendaftaran SATUSEHAT (contoh)")), validUntil: s.day(330) }))));
  at(-12, "09:30", async () => {
    const { staff, me } = await must("team", listTeam(db, await po()));
    for (const p of staff.filter((x) => x.id !== me)) await must("access", confirmMemberAccess(db, await po(), p.id, p.roles));
  });
  at(-2, "11:00", async () => void (await must("invite", inviteMember(db, await po(), text.team.waiting.email, text.team.waiting.name, text.team.waiting.roles))));

  // ── What a bill needs, asked by one and approved by another; the withholding tax still waits ──
  const b = text.billing;
  const value = async (kind: string, payload: object, evidence: string, reason: string, approve = true) => {
    const { id: asked } = await must(kind, requestDecision(db, await onb(), { kind, payload, evidence, responsible: b.responsible, responsibleOn: s.day(first - 3), effectiveFrom: null, reason }));
    if (approve) await must(kind, decideDecision(db, await po(), asked, true, "Sesuai berkas"));
  };
  at(first, "09:30", async () => {
    await value("tax_status", { is_pkp: false }, b.taxStatusEvidence, "Belum pengusaha kena pajak");
    await value("tax_treatment", {}, b.taxTreatmentEvidence, "Jasa penyediaan aplikasi");
    await value("bank_account", b.bank, b.bankEvidence, "Rekening untuk tagihan server");
  });
  at(-1, "14:10", () => value("income_tax", { rate_bp: 200 }, b.incomeTaxEvidence, "Klinik memotong pajak atas jasa", false));

  // ── Permintaan demo ──
  for (const a of text.applications) {
    at(Math.max(a.day, first), "10:05", async () => {
      const follow = "follow" in a && a.follow ? s.day(a.follow) : null;
      const made = await must("application", addDemoApplication(db, await onb(), key(), { clinic: a.clinic, city: a.city, branches: a.branches, name: a.name, role: a.role, whatsapp: a.whatsapp, email: a.email,
        system: a.system, notes: a.notes, channel: a.channel, agreedOn: s.day(Math.max(a.day, first)), followUpOn: null }, PRIVACY_VERSION));
      if ("clinicKey" in a && a.clinicKey) demos.set(a.clinicKey, made.id);
      let state = "baru";
      for (const [n, to, note] of a.steps as [number, string, string][])
        at(n, "15:20", async () => { await must("application", setDemoApplication(db, await onb(), made.id, to, state, note)); state = to; });
      if (follow) at(-1, "16:10", async () => {
        const { application: x } = await must("application", demoApplication(db, await onb(), made.id));
        await must("follow", followDemoApplication(db, await onb(), made.id, follow, x.assigned_id, { on: x.follow_up_on, by: x.assigned_id }));
      });
    });
  }

  // ── The clinics ──
  const create = async (k: keyof typeof text.clinics) => {
    const c: Clinic = text.clinics[k];
    const made = await must(k, createTenant(db, await onb(), { legalName: c.legalName, sak: c.sak as "ep" | "emkm", branchCode: c.branches[0].code, branchName: c.branches[0].name, timezone: "Asia/Jakarta", ownerName: c.owner, ownerEmail: c.ownerEmail }, demos.get(k) ?? null));
    if (!demos.has(k)) await must(k, setClinicContact(db, await onb(), made.tenant_id, c.contact, null)); // else it came along from the demo request
    return made;
  };
  const paper = async (k: string, who: Person, role: Role, branchId: string | undefined, obligationKey: string) => {
    const { fileId } = await s.inClinic(who, role, branchId, (c) => uploadEvidence(c, { obligationKey, fileName: `${obligationKey}.pdf`, content: s.pdf(`${obligationKey} ${text.clinics[k as "live"].legalName}`), expertName: "Konsultan Kepatuhan Contoh", documentDate: s.day(first) }));
    await s.inClinic(clinics.get(k)!, "owner", undefined, async (c) => decideEvidence(c, (await c.query<{ i: string }>(`select item_id as i from evidence_files where id = $1`, [fileId])).rows[0].i, fileId, "approved"));
  };
  /** The Owner takes the invitation, signs the agreement, and the preparation starts with every branch. */
  const start = async (k: keyof typeof text.clinics, invitation: string) => {
    const c: Clinic = text.clinics[k];
    const { token } = await must(k, approveOwnerInvite(db, await po(), invitation));
    const owner = await s.accept(token, "owner");
    clinics.set(k, owner);
    await paper(k, owner, "owner", undefined, "processor_agreement_signed");
    await must(k, advanceTenant(db, await onb(), owner.tenantId, "onboarding", "Perjanjian pengolahan data sudah disetujui"));
    for (const x of c.branches.slice(1)) await s.inClinic(owner, "owner", undefined, (d) => createBranch(d, { code: x.code, name: x.name, timezone: "Asia/Jakarta" }));
  };
  const items = async (k: keyof typeof text.clinics) => {
    const c: Clinic = text.clinics[k];
    for (const i of (await must(k, checklist(db, await onb(), id(k)))).items.filter((x) => x.status === "open")) {
      const [done, open] = [c.checklist?.[i.item], c.open?.[i.item]];
      const optional = OPTIONAL_ITEMS.includes(i.item);
      if (!done && !open && !(optional && c.head)) continue;
      await must(i.item, setChecklistItem(db, await onb(), id(k), { branchId: i.branch_id, item: i.item, status: open ? "open" : optional ? "not_applicable" : "done", note: done ?? open ?? "Belum dipakai klinik ini", ownerId: null }));
    }
  };
  const goLive = async (k: "live" | "paused") => {
    const c: Clinic = text.clinics[k], owner = clinics.get(k)!;
    const branches = (await s.inClinic(owner, "owner", undefined, (d) => d.query<{ id: string }>(`select id from branches order by created_at, id`))).rows.map((r) => r.id);
    const { token } = await s.inClinic(owner, "owner", undefined, (d) => invite(d, { email: c.head!.email, name: c.head!.name, roles: ["facility_head"], branchIds: branches, phone: c.head!.phone }));
    const head = await s.accept(token, "staff");
    for (const p of PAPERS) await paper(k, head, "facility_head", branches[0], p);
    for (const p of OWNER_PAPERS) await paper(k, owner, "owner", undefined, p);
    await items(k);
    await must(k, advanceTenant(db, await po(), owner.tenantId, "live", "Daftar penyiapan dan kepatuhan sudah selesai"));
    await must(k, issueBilling(db, await onb(), owner.tenantId));
  };
  const nextMonth = (n: number) => { const d = new Date(`${s.day(n).slice(0, 7)}-15T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1); return d.toISOString().slice(0, 7); };
  const fee = async (k: "live" | "paused" | "preparing", n: number) =>
    must(k, requestBilling(db, await onb(), id(k), { kind: "server_fee_change", amountRupiah: text.clinics[k].fee, effectiveMonth: nextMonth(n) }, text.clinics[k].feeReason));

  for (const [k, from, live] of [["live", first, first + 6], ["paused", first + 1, first + 7]] as const) {
    let invitation = "";
    at(from, "11:15", async () => { invitation = (await create(k)).invitation_id; });
    at(from + 1, "13:40", () => start(k, invitation));
    at(from + 2, "09:50", async () => void (await must(k, decideBilling(db, await po(), (await fee(k, from + 2)).id, true, "Sesuai penawaran"))));
    at(live, "10:20", () => goLive(k));
  }
  let preparing = "";
  at(-18, "11:15", async () => { preparing = (await create("preparing")).invitation_id; });
  at(-17, "13:40", () => start("preparing", preparing));
  at(-3, "14:30", () => items("preparing"));
  at(-1, "15:40", async () => void (await fee("preparing", -1)));
  at(-1, "11:30", async () => { const made = await create("new"); clinics.set("new", { tenantId: made.tenant_id, accountId: "", staffId: "" }); }); // the invitation waits for a Pemilik Platform
  at(first, "15:30", async () => {
    await must("contact", setClinicContact(db, await onb(), s.own.tenantId, text.own.contact, null));
    await must("first bill", issueBilling(db, await onb(), s.own.tenantId));
  });
  for (const [k, notes] of [["own", text.own.notes], ...Object.entries(text.clinics).map(([x, c]) => [x, c.notes] as const)] as const)
    for (const n of notes) at(n.day, "16:45", async () => void (await must("note", addClinicNote(db, await onb(), id(k), key(), n.body))));

  // ── The jobs of the worker, and who pays: two clinics within four days, the third not at all ──
  for (let n = first; n <= 0; n++) {
    at(n, "06:10", async () => {
      await runBillingDaily(s.owner, new Date());
      await expireSessions(s.owner);
    });
    at(n, "10:00", async () => void (await applyApprovedRequests(s.owner)));
    at(n, "13:15", async () => {
      for (const k of ["own", "live"]) {
        if (!clinics.has(k)) continue;
        const d = await must("bills", billingDetail(db, await onb(), id(k)));
        for (const i of d.invoices.filter((x) => x.payable > 0 && x.issue_date <= s.day(n - 4) && !x.transfers.some((y) => y.state === "recorded"))) await pay(k, d.tenant.name!, i, s.day(n));
      }
    });
  }
  const pay = async (k: string, sender: string, i: { id: string; number: string; payable: number }, on: string, confirm = true) => {
    const r = await must(k, recordTransfer(db, await onb(), { invoiceId: i.id, key: randomUUID(), receivedOn: on, amount: i.payable, sender, reference: `TRF-${i.number}` }));
    if (confirm) await must(k, decideTransfer(db, await po(), r.id, true, ""));
  };
  at(-6, "09:40", async () => {
    const r = await must("suspension", requestLifecycle(db, await onb(), id("paused"), "suspension", text.clinics.paused.suspend));
    await must("suspension", decideLifecycle(db, await po(), r.id, true, "Sudah diingatkan dua kali"));
    const done = await runLifecycleExecutor(s.owner);
    if (done.applied !== 1) throw new Error(`demo seed console: the suspension was not applied (${JSON.stringify(done)})`);
  });
  at(-1, "15:05", async () => { // the oldest bill is paid; the other Pemilik Platform still compares it with the statement of the bank
    const d = await must("bills", billingDetail(db, await onb(), id("paused")));
    const oldest = d.invoices.filter((x) => x.payable > 0).sort((x, y) => x.due_date.localeCompare(y.due_date))[0];
    await pay("paused", d.tenant.name!, oldest, s.day(-1), false);
  });

  // ── Pemberitahuan ── none of them stands on the pages of the demo clinic now
  const n = text.notices;
  const notice = async (who: Caller, kind: string, x: { title: string; body: string }, to: string[], parts: string[], startsAt: number, endsAt: number | null) =>
    must("notice", saveNotice(db, await who(), { id: null, key: randomUUID(), version: null, kind, title: x.title, body: x.body, audience: to.length ? "chosen" : "all", clinics: to, parts,
      startsAt: new Date(startsAt).toISOString(), endsAt: endsAt === null ? null : new Date(endsAt).toISOString() }));
  const step = async (who: Caller, x: { id: string; version: number }, state: string, body: string) => ({ id: x.id, version: (await must("notice", updateNotice(db, await who(), x.id, x.version, state, body, null))).version });
  let incident: { id: string; version: number }, planned: { id: string; version: number };
  at(-9, "09:20", async () => {
    incident = await step(po, await notice(support, "incident", n.incident, [], ["whatsapp"], wib(s.day(-9), "08:50"), null), "investigating", "");
  });
  at(-9, "10:05", async () => { incident = await step(support, incident, "monitoring", n.incident.monitoring); });
  at(-9, "11:30", async () => {
    incident.version = (await must("incident", recordIncident(db, await support(), incident.id, incident.version, { personal: false, knownAt: null, toldAt: null, toldHow: null, toldTo: null }))).version;
    await step(support, incident, "done", n.incident.done);
  });
  at(-15, "14:00", async () => { planned = await step(support, await notice(support, "maintenance", n.maintenanceDone, [id("live")], ["payment"], wib(s.day(-12), "20:00"), wib(s.day(-12), "21:00")), "scheduled", ""); });
  at(-12, "20:01", async () => { planned = await step(support, planned, "running", "Pembaruan dimulai."); });
  at(-12, "20:17", async () => void (await step(support, planned, "done", n.maintenanceDone.done)));
  at(-22, "13:00", async () => {
    const x = await step(po, await notice(support, "maintenance", n.withdrawn, [], ["booking"], wib(s.day(-16), "22:00"), wib(s.day(-16), "22:30")), "scheduled", "");
    at(-20, "09:10", async () => void (await step(po, x, "withdrawn", n.withdrawn.why)));
  });
  at(-5, "10:30", async () => void (await step(support, await notice(support, "announcement", n.published, [id("live")], ["report"], wib(s.day(-5), "10:00"), wib(s.day(14), "10:00")), "published", "")));
  at(-1, "13:30", async () => {
    await step(support, await notice(support, "maintenance", n.maintenanceNext, [id("live"), id("preparing")], ["app", "sign_in"], wib(s.day(3), "01:00"), wib(s.day(3), "01:30")), "scheduled", "");
    await notice(support, "announcement", n.draft, [], ["report"], wib(s.day(2), "08:00"), wib(s.day(30), "08:00")); // a draft for every clinic: published by a Pemilik Platform
  });

  // ── Sesi bantuan ──
  for (const x of text.support)
    at(x.day, "14:45", async () => {
      const { id: session, state } = await must("support", openSession(db, await support(), { tenantId: id(x.clinic), purpose: x.purpose, scope: x.scope, minutes: x.minutes }));
      const at0 = wib(s.day(x.day), "14:45");
      if (state === "pending_approval" && "approve" in x)
        t.plan(at0 + 6 * 60_000, async () => {
          const r = await s.inClinic(clinics.get(x.clinic)!, "owner", undefined, (d) => decideScope(d, session, x.approve!));
          if (!r.ok) throw new Error(`demo seed console: the Owner could not decide a session (${r.reason})`);
        });
      if ("end" in x) t.plan(at0 + x.end! * 60_000, async () => void (await must("support", endSession(db, await support(), session))));
    });

  // ── Pemulihan akun ── the new link of the approved one is dropped here; the person would get it from the team
  const recover = (k: string, note: string) => async (who: Caller) =>
    (await must("recovery", askRecovery(db, await who(), { requestId: null, tenantId: id(k), staffId: clinics.get(k)!.staffId, vendorStaffId: null, reached: "whatsapp", met: "video", nameOk: true, note }))).id;
  const r = text.recoveries;
  at(-24, "10:50", async () => void (await must("recovery", decideRecovery(db, await po(), await recover("live", r.approved.note)(support), true, r.approved.why))));
  at(-10, "16:20", async () => void (await must("recovery", decideRecovery(db, await po(), await recover("preparing", r.declined.note)(support), false, r.declined.why))));
  t.plan(s.realNow() - 2 * HOUR, async () => void (await recover("paused", r.waiting.note)(support)));
}
