// The office of the clinic in the eight weeks of the demo: what a clinic settles before it opens (Persiapan klinik), leave requests, invitations, licences, targets,
// the monthly look at who opened a record, privacy requests, and marketing. Real commands by the role that may, on the clock of clock.ts, as desk.ts. The people of
// the contact requests are its own (content/more-office.json); the patients of a privacy request or voucher are taken from those the branch has already treated.
// No link or token of an invitation is kept: invite() returns one, and it is dropped.
import { recordAccessCheck } from "../../src/modules/audit/access-check.ts";
import { setBranchTarget, setStaffTarget } from "../../src/modules/commission/targets/targets.ts";
import { requestRecordCopy } from "../../src/modules/clinical/records/records.ts";
import { proposeScenarioDraft } from "../../src/modules/crm/automation/automation.ts";
import { archiveSegment, saveSegment } from "../../src/modules/crm/campaigns/campaigns.ts";
import { type CampaignChannel, createLead, type LeadSource, saveCampaign } from "../../src/modules/crm/leads/leads.ts";
import { createLetter, signLetter } from "../../src/modules/documents/documents.ts";
import { setPharmacyRules, setProfile } from "../../src/modules/inventory/groups.ts";
import { saveItem } from "../../src/modules/inventory/stock.ts";
import { updateProfile } from "../../src/modules/org/branches/branches.ts";
import { decideCredential, recordCredential } from "../../src/modules/org/licences/licences.ts";
import { cancelInvite, invite } from "../../src/modules/org/staff/staff.ts";
import type { Role } from "../../src/auth/policy.ts";
import { withdrawConsent } from "../../src/modules/patients/consents/consents.ts";
import { type ContactDecision, decideContact, requestContactClearing, setClearingRule } from "../../src/modules/privacy/contacts/contacts.ts";
import { approveCopyTask, openTaskCopy, sendCopyTask } from "../../src/modules/privacy/copy-tasks.ts";
import { type ProcessorInput, saveProcessor } from "../../src/modules/privacy/privacy.ts";
import { assignDsr, closeDsr, confirmCopyHandoff, linkDsrEvidence, logDsr, verifyDsrIdentity } from "../../src/modules/privacy/requests/db.ts";
import { createPromoCode, type PromoTerms, setPromoCode } from "../../src/modules/promo/promo.ts";
import { giveVoucher, type NewVoucher, withdrawVoucher } from "../../src/modules/promo/vouchers.ts";
import { recordDelegation, revokeDelegation } from "../../src/modules/safety/delegation.ts";
import { decideLeaveRequest, type LeaveKind, sendLeaveRequest, withdrawLeaveRequest } from "../../src/modules/scheduling/rosters/rosters.ts";
import { changeSetting } from "../../src/modules/settings/settings.ts";
import { setTaxProfile } from "../../src/modules/tax/tax.ts";
import { adoptValues, clinicalValues } from "../../src/modules/treatment/adopt-values.ts";
import { momentsOf, PAIR_LINES, PAIRS_SOURCE, pairsFrom, PROPOSAL, type RescueInput, sortsOf } from "../../src/modules/treatment/starting-values.ts";
import text from "./content/more-office.json";
import { key, type timeline, wib, type World } from "./life.ts";

export function planMoreOffice(w: World, t: ReturnType<typeof timeline>) {
  const { as } = w;
  const { OWN, MGR, FH, CS, MKT, PH, RO, AP } = w.staff;
  const branches = [w.b1, w.b2];
  const first = -w.days;
  const at = (d: number, hhmm: string, run: () => Promise<void>) => {
    if (wib(w.day(d), hhmm) <= w.realNow() - 60_000) t.plan(wib(w.day(d), hhmm), run); // nothing after the moment of seeding
  };
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  const taken = new Set<string>();
  /** A grown-up whom the branch has treated and whose record is signed, nobody twice; `consent`: who takes promo messages, with that consent. */
  const treated = async (branch: string, consent = false) => {
    const r = (await w.owner.query<{ id: string; consent: string | null }>(`select p.id, (select c.id from consents c where c.patient_id = p.id and c.purpose = 'marketing_wa' and c.withdrawn_at is null limit 1) as consent
        from patients p where p.birth_date < current_date - interval '20 years' and p.id <> all($2::uuid[]) and not exists (select 1 from data_subject_requests d where d.patient_id = p.id)
         and not exists (select 1 from record_copy_requests q where q.patient_id = p.id) and exists (select 1 from visits v join examinations e on e.visit_id = v.id join record_versions s on s.examination_id = e.id
           where v.patient_id = p.id and v.branch_id = $1 and v.closed_at is not null)
         and ($3 = false or exists (select 1 from consents c where c.patient_id = p.id and c.purpose = 'marketing_wa' and c.withdrawn_at is null))
       order by p.created_at desc, p.id limit 1`, [branch, [...taken], consent])).rows[0];
    if (!r) throw new Error("demo seed: the office finds no treated patient of the branch");
    taken.add(r.id);
    return r;
  };

  // ── Persiapan klinik ── settled before the first patient; the group of every product and the clinical numbers follow while the clinic runs.
  at(first, "07:50", async () => {
    await as(OWN, (db) => setTaxProfile(db, key(), { isPkp: false, npwp: text.tax.npwp, taxAddress: text.tax.address, reason: text.tax.reason }));
    await as(OWN, (db) => changeSetting(db, { key: "SET-14", branchId: null, value: { metode: ["tunai", "qris", "edc", "transfer", "saldo"], provider: "mock", link_jam: 24 }, reason: text.payments.reason }));
    for (const [i, b] of branches.entries()) await as(OWN, (db) => updateProfile(db, b, { nib: text.nib[i] }));
    await as(OWN, (db) => setClearingRule(db, key(), { months: 12, from: w.day(first), responsible: "Rania Prameswari", responsibleOn: w.day(first) }));
  });
  at(-16, "14:20", async () => {
    const cosmetics = (await w.owner.query<{ id: string; unit: string; storage: "ruang"; high: boolean }>(`select si.id, si.unit, si.storage, si.high_value as high from stock_items si join catalog_items c on c.id = si.catalog_item_id
      where c.code like 'PRD-%' and si.id = any($1::uuid[]) and si.registration_no is null order by c.code`, [[...w.stock.values()]])).rows;
    for (const [i, x] of cosmetics.entries()) {
      await as(PH, (db) => saveItem(db, key(), x.id, { unit: x.unit, storage: x.storage, highValue: x.high, active: true, registrationNo: `NA000000001${String(i + 1).padStart(2, "0")}`, registrationUntil: w.day(700), registrationCheckedOn: w.day(-16) }));
      await as(PH, (db) => setProfile(db, key(), x.id, { group: "cosmetic" }));
    }
    await as(PH, (db) => setPharmacyRules(db, key(), w.day(14)));
  });
  // The responsible doctor reads the proposal of the app and confirms it for each branch; what was confirmed before (desk.ts) stays.
  for (const [i, branch] of branches.entries())
    at(-2, i ? "18:20" : "17:40", async () => void (await as(FH, async (db) => {
      const v = await clinicalValues(db);
      const services = v.services.filter((s) => !s.rule).map((s) => {
        const sort = sortsOf(s.category, s.devices)[0];
        return { item_id: s.item_id, sort, min_days: PROPOSAL[sort].minDays, moments: momentsOf(PROPOSAL[sort]), source: PROPOSAL[sort].source };
      });
      const r = text.rescue[i];
      await adoptValues(db, key(), branch, { seen: v.seen, services, ...(v.pairs ? {} : { pairs: pairsFrom(Object.fromEntries(PAIR_LINES.map((l) => [l.code, l.days]))), pairs_source: PAIRS_SOURCE }),
        rescue: (r.kind === "hospital" ? { ...r, asked_on: w.day(-3) } : r) as RescueInput });
    }, { branchId: branch })));

  // ── Cuti dan izin ── most of them of people without patients of their own; three wait for the manager.
  const people = { RO, FH, MGR, FO1: w.fo[w.b1], FO2: w.fo[w.b2], THR: w.teams[0].therapist, BC1: w.teams[0].bc, BC2: w.teams[1].bc };
  for (const l of text.leave) {
    const [who, o] = [people[l.who as keyof typeof people], { branchId: branches[l.branch] }];
    at(l.asked, "07:35", async () => {
      const id = await as(who, (db) => sendLeaveRequest(db, { branchId: o.branchId, kind: l.kind as LeaveKind, from: w.day(l.from), to: w.day(l.to), note: l.note }), o);
      const { answer } = l;
      if (answer === "withdrawn") t.plan(Date.now() + 26 * 3_600_000, () => as(who, (db) => withdrawLeaveRequest(db, id), o));
      else if (answer) t.plan(Date.now() + 80 * 60_000, async () => void (await as(who === MGR ? OWN : MGR, (db) => decideLeaveRequest(db, id, answer === "yes", answer === "yes" ? null : answer), o)));
    });
  }

  // ── Undangan, izin, pelimpahan, target ── a central role is invited by the owner only.
  for (const i of text.invitations)
    at(i.day, "10:35", async () => {
      const { invitationId } = await as(i.role === "central_cs" ? OWN : AP, (db) => invite(db, { email: i.email, name: i.name, roles: [i.role as Role], branchIds: i.branches.map((b) => branches[b]), phone: i.phone, days: i.days }));
      if (i.cancelled) at(i.cancelled, "09:25", () => as(AP, (db) => cancelInvite(db, invitationId)));
    });
  const c = text.certificates;
  const certificate = (n: { number: string; note: string }, from: number) => as(AP, (db) => recordCredential(db, key(), w.teams[1].therapist.staffId,
    { kind: "sertifikat", number: n.number, issuer: c.issuer, profession: "terapis", scope: c.scope, validFrom: w.day(from), expiresOn: w.day(from + 720), evidenceNote: n.note }));
  at(-40, "13:10", async () => {
    const { credentialId } = await certificate(c.unclear, -60);
    t.plan(wib(w.day(-39), "11:15"), async () => void (await as(FH, (db) => decideCredential(db, key(), credentialId, false, c.unclear.why))));
  });
  at(-37, "13:20", async () => {
    const { credentialId } = await certificate(c.clear, -60);
    t.plan(wib(w.day(-36), "11:05"), async () => void (await as(FH, (db) => decideCredential(db, key(), credentialId, true, null))));
  });
  at(-1, "11:45", async () => { // the permit of the second nurse ends soon: the new one waits for the responsible doctor
    const nurse = w.teams[1].nurse.staffId;
    const old = (await w.owner.query<{ id: string }>(`select id from staff_credentials where staff_id = $1 and kind = 'sipp' and branch_id = $2 and state = 'verified'`, [nurse, w.b2])).rows[0].id;
    await as(AP, (db) => recordCredential(db, key(), nurse, { kind: "sipp", number: c.renewal.number, issuer: c.renewal.issuer, profession: "perawat", branchId: w.b2, validFrom: w.day(-3), expiresOn: w.day(362), evidenceNote: c.renewal.note, replaces: old }));
  });
  for (const d of text.delegations) {
    const [branch, team] = [branches[d.branch], w.teams[d.branch]];
    at(d.from, "16:20", async () => {
      const { delegationId } = await as(FH, (db) => recordDelegation(db, key(), branch, { staffId: team[d.who as "nurse"].staffId, category: d.category, doctorId: team.doc.staffId, validFrom: w.day(d.from), validUntil: w.day(d.until), paperRef: d.paper }), { branchId: branch });
      if (d.ended) at(d.ended, "15:50", async () => void (await as(FH, (db) => revokeDelegation(db, key(), delegationId, d.why!), { branchId: branch })));
    });
  }
  // Every month its targets (the current month of the branches and BC stands in fill.ts and seed.ts), and after a month the look at who opened a record.
  const now = w.day(0).slice(0, 7);
  for (let d = first; d < 0; d++) {
    const month = w.day(d).slice(0, 7);
    if (month < now && (d === first || w.day(d).endsWith("-01")))
      at(d, "09:05", async () => {
        for (const [i, b] of branches.entries()) {
          const [closingValueTarget, plansTarget] = text.targets.bc[i];
          await as(OWN, (db) => setStaffTarget(db, key(), w.teams[i].bc.staffId, month, { closingValueTarget, plansTarget }));
          await as(OWN, (db) => setBranchTarget(db, key(), b, month, text.targets.branches[i]));
        }
      });
    if (d > first && w.day(d).endsWith("-03"))
      for (const [i, branch] of branches.entries())
        at(d, i ? "16:40" : "16:15", async () => void (await as(FH, (db) => recordAccessCheck(db, key(), { month: w.day(d - 5).slice(0, 7), note: text.accessNotes[i] }), { branchId: branch })));
  }

  // ── Privasi & Data ──
  at(first + 3, "14:15", async () => {
    for (const p of text.processors) await as(OWN, (db) => saveProcessor(db, key(), null, p as ProcessorInput));
  });
  const x = text.requests;
  /** A request that came in half an hour ago; `identity`: checked at once. */
  const asked = async (patientId: string, r: Omit<Parameters<typeof logDsr>[2], "patientId" | "receivedAt" | "requester">, identity?: Parameters<typeof verifyDsrIdentity>[2]) => {
    const { id } = await as(OWN, (db) => logDsr(db, key(), { patientId, requester: "patient", receivedAt: ago(30), ...r }));
    if (identity) {
      await as(OWN, (db) => verifyDsrIdentity(db, id, identity));
      await as(OWN, (db) => assignDsr(db, id, OWN.staffId));
    }
    return id;
  };
  const told = (channel: "whatsapp" | "email" | "in_person", deliveryRef: string) => ({ deliveryChannel: channel, deliveryConfirmedAt: new Date(), deliveryRef });
  at(-41, "13:35", async () => {
    const id = await asked((await treated(w.b1)).id, { right: "erasure", channel: "email" }, "ktp_video");
    t.plan(wib(w.day(-39), "10:30"), () => as(OWN, (db) => closeDsr(db, id, { outcome: "refused", basisCode: "refused_medical_record_retention_pmk24_2022", note: x.erasureRefused, ...told("email", "CONTOH/TLK/0136") })));
  });
  for (const [d, branch, right, channel, note, ref] of [[-28, w.b2, "erasure", "email", x.erasurePartly, "CONTOH/PDP/0131"], [-22, w.b1, "consent_withdrawal", "whatsapp", x.withdrawal, "CONTOH/TRK/0127"]] as const)
    at(d, "13:05", async () => {
      const p = await treated(branch, true);
      const id = await asked(p.id, { right, channel }, "ktp_video");
      t.plan(wib(w.day(d + 1), "10:50"), async () => {
        const out = await as(CS, (db) => withdrawConsent(db, key(), { consentId: p.consent!, channel: "whatsapp", reason: x.withdrawalReason }));
        if (!out.ok) throw new Error(`demo seed: the consent was not withdrawn (${out.code})`);
        await as(OWN, (db) => linkDsrEvidence(db, id, { kind: "consent_withdrawal", linkId: p.consent! }));
        await as(OWN, (db) => closeDsr(db, id, { ...(right === "erasure" ? { outcome: "partially_fulfilled", basisCode: "partial_medical_record_retention_pmk24_2022" } : { outcome: "fulfilled", basisCode: "fulfilled_consent_withdrawn" }), note, ...told(channel, ref) }));
      });
    });
  at(-9, "15:10", async () => {
    const id = await asked((await treated(w.b2)).id, { right: "restriction", channel: "phone", requestedPurposes: ["publication"] });
    t.plan(wib(w.day(-8), "11:20"), () => as(OWN, (db) => closeDsr(db, id, { outcome: "withdrawn", basisCode: "withdrawn_by_requester", note: x.taken, withdrawalSource: "phone", withdrawalAttestation: x.takenBy })));
  });
  at(-2, "15:25", async () => void (await asked((await treated(w.b1, true)).id, { right: "restriction", channel: "email", requestedPurposes: ["marketing_wa", "publication"] }, "ktp_video")));
  // Salinan rekam medis: one was checked by the doctor and handed over; one is made and waits for the doctor, one waits to be made, one came in today.
  const copy = (d: number, branch: string, made: boolean, done = false) =>
    at(d, "12:20", async () => {
      const patient = (await treated(branch)).id;
      const id = await asked(patient, { right: "access", channel: "in_person" }, "ktp_in_person");
      const task = await as(OWN, (db) => sendCopyTask(db, key(), id, branch));
      if (!made) return;
      t.plan(Date.now() + 100 * 60_000, async () => {
        const { requestId } = await as(RO, (db) => requestRecordCopy(db, key(), patient, x.copyReason), { branchId: branch });
        if (!done) return;
        const doc = w.teams[branches.indexOf(branch)].doc; // the morning team of the branch
        t.plan(wib(w.day(d + 1), "09:50"), async () => {
          await as(doc, (db) => openTaskCopy(db, requestId), { branchId: branch });
          await as(doc, (db) => approveCopyTask(db, key(), task, requestId), { branchId: branch });
        });
        t.plan(wib(w.day(d + 2), "13:15"), async () => {
          const handoffRef = "CONTOH/SRT/0103";
          await as(OWN, (db) => confirmCopyHandoff(db, id, { copyRequestId: requestId, artifactSha256: null, channel: "in_person", handedOffAt: ago(5), handoffRef }));
          await as(OWN, (db) => linkDsrEvidence(db, id, { kind: "record_copy", linkId: requestId, handoffRef }));
          await as(OWN, (db) => closeDsr(db, id, { outcome: "fulfilled", basisCode: "fulfilled_delivered", note: x.copyDone, ...told("in_person", handoffRef) }));
        });
      });
    });
  copy(-12, w.b1, true, true);
  copy(-2, w.b1, true);
  copy(-1, w.b1, false);
  copy(-1, w.b2, false);
  at(0, "08:45", async () => void (await asked((await treated(w.b2)).id, { right: "access", channel: "whatsapp" })));

  // ── Surat dokter ── after closing time the doctor of the day writes one for a patient seen today; a few stay a draft.
  for (const [d, k, signed] of [[-26, 0, true], [-21, 1, true], [-17, 0, true], [-13, 1, true], [-10, 0, true], [-6, 1, true], [-4, 0, true], [-3, 1, false], [-1, 0, true], [-1, 1, false]] as const)
    at(d, "20:40", async () => {
      const [branch, doc] = [branches[k], w.teams[k].doc];
      const visit = (await w.owner.query<{ id: string }>(`select v.id from visits v join examinations e on e.visit_id = v.id where v.branch_id = $1 and e.author_id = $2 and (v.checked_in_at at time zone 'Asia/Jakarta')::date = $3
         and v.closed_at is not null and not exists (select 1 from medical_letters m where m.visit_id = v.id) order by v.checked_in_at limit 1`, [branch, doc.staffId, w.day(d)])).rows[0]?.id;
      if (!visit) return; // the team saw nobody here that day
      const { letterId } = await as(doc, (db) => createLetter(db, key(), visit, w.letter), { branchId: branch });
      if (!signed) return;
      const s = await w.stepUp(doc);
      await as(doc, (db) => signLetter(db, key(), letterId, s.stepUp), { branchId: branch, session: s.binding });
    });

  // ── Kampanye, promo, calon pasien ──
  const campaigns: string[] = [];
  at(-34, "10:10", async () => {
    for (const p of text.campaigns) campaigns.push((await as(MKT, (db) => saveCampaign(db, key(), { ...p, channel: p.channel as CampaignChannel }))).campaignId);
    for (const s of text.segments) {
      const { segmentId } = await as(MKT, (db) => saveSegment(db, key(), { name: s.name, rules: { ...(s.branch === undefined ? {} : { branch_id: branches[s.branch] }), ...s.rules } as Parameters<typeof saveSegment>[2]["rules"] }));
      if (s.archived) at(-20, "10:15", async () => void (await as(MKT, (db) => archiveSegment(db, key(), segmentId, true))));
    }
  });
  // Few of them ask about their data: four were answered, two wait for the owner.
  const decision: Record<string, ContactDecision> = { cleared: { state: "cleared", method: "message_from_number", told: "whatsapp", nothingOpen: true }, answered: { state: "answered", told: "whatsapp" },
    declined: { state: "declined", reason: "not_owner", told: "whatsapp" }, held: { state: "held", reason: "payment", told: "phone" } };
  for (const p of text.contacts)
    at(p.met, "10:55", async () => {
      const { leadId } = await as(CS, (db) => createLead(db, key(), { source: p.source as LeadSource, branchId: branches[p.branch], contactName: p.name, contactPhone: p.phone, ...(p.campaign === undefined ? {} : { campaignId: campaigns[p.campaign] }) }));
      if (p.asked) at(p.asked, "11:25", async () => {
        const id = await as(CS, (db) => requestContactClearing(db, key(), { kind: p.kind as "erase" | "question", leadId, askedAt: ago(20) }));
        if (p.how) at(p.answered!, "14:35", async () => void (await as(OWN, (db) => decideContact(db, key(), id, decision[p.how!], "open|"))));
      });
    });
  for (const p of text.promos)
    at(p.day, "11:10", async () => {
      const itemIds = p.items.map((i) => (w.services.get(i) ?? w.products.get(i))!.itemId);
      const id = await as(MKT, (db) => createPromoCode(db, key(), p.code, p.quota, { ...p.terms, validFrom: w.day(p.day + p.from), validTo: w.day(p.day + p.until), itemIds, ...(p.branch === undefined ? {} : { branchIds: [branches[p.branch]] }) } as PromoTerms));
      if (p.paused) at(p.paused, "11:15", () => as(MKT, (db) => setPromoCode(db, key(), id, { active: false })));
    });
  for (const v of text.vouchers)
    at(v.day, "17:25", async () => {
      const [branchId, by] = [branches[v.branch], v.by === "owner" ? OWN : MGR];
      const patient = (await treated(branchId)).id;
      const given = await as(by, (db) => giveVoucher(db, key(), patient, { amount: v.amount, reason: v.reason, note: v.note ?? null, validTo: w.day(v.until), branchIds: [branchId], minSpend: v.minSpend } as NewVoucher), { branchId });
      if (v.withdrawn) at(v.withdrawn, "09:15", () => as(OWN, (db) => withdrawVoucher(db, given.voucher_id)));
    });
  at(-1, "16:30", async () => void (await as(MKT, (db) => proposeScenarioDraft(db, key(), text.automation.value, text.automation.reason))));
}
