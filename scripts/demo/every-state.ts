// The states a review looks for and no other plan of the demo reaches: a drip that runs, a stopped treatment, a patient with several doctors or none, a discount that waits
// at the desk, a refused consent, a medicine in parts, a month whose commission and pay are paid. Every step runs the real command of the app at its own hour of the clock.
// The people are its own (PEOPLE): nobody of the other plans is touched. Money comes in by transfer: life.ts counts the drawers and the card terminals from its own list.
import { decideApproval } from "../../src/modules/approvals/approvals.ts";
import { issueKasirInvoice, openKasirInvoice, requestVoid } from "../../src/modules/cashier/kasir/kasir.ts";
import { writeOffAsOwner } from "../../src/modules/cashier/receivables/receivables.ts";
import { setBranchPrice } from "../../src/modules/catalog/prices/prices.ts";
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints.ts";
import { captureConsent, consentText, withdrawConsent } from "../../src/modules/clinical/consent/consent.ts";
import { refusalText } from "../../src/modules/clinical/consent/refusal-text.ts";
import { refusalParts, refuseTreatment } from "../../src/modules/clinical/consent/refusal.ts";
import { confirmExplanation } from "../../src/modules/clinical/consent/rules.ts";
import { addPlanItem, closePlan, createPlan, saveExam, setMark } from "../../src/modules/clinical/exam/exam.ts";
import { addEvaluation } from "../../src/modules/clinical/progress/progress.ts";
import { addRecordAddendum, signRecord } from "../../src/modules/clinical/records/records.ts";
import { recordSource } from "../../src/modules/crm/sources/sources.ts";
import type { PatientSource } from "../../src/modules/crm/sources/labels.ts";
import { requestTenantExport } from "../../src/modules/export/tenant.export.ts";
import { getTransfer, sendToBranch } from "../../src/modules/inventory/depots/depots.ts";
import { decideReturn, issueMaterials, requestMaterials, returnLeftovers } from "../../src/modules/inventory/materials/materials.ts";
import { noteRequest, receiveChecked } from "../../src/modules/inventory/transfers/transfers.ts";
import { assignRole } from "../../src/modules/org/roles/roles.ts";
import { addBeneficiary, setPackageSharing } from "../../src/modules/packages/sharing/sharing.ts";
import { addContact, setPatientWishes } from "../../src/modules/patients/contact/contact.ts";
import { registerPatient, sealIdentity } from "../../src/modules/patients/patients.ts";
import { payMonth, paySheet, sendSheet } from "../../src/modules/pay/pay.ts";
import { makeCopy } from "../../src/modules/pharmacy/copy.ts";
import { addPrescriptionItem, createPrescription, signPrescription } from "../../src/modules/pharmacy/pharmacy.ts";
import { requestPickup } from "../../src/modules/pharmacy/pickups.ts";
import { declineProduct } from "../../src/modules/pharmacy/product-bill.ts";
import { addNotice, assessBreach, concludeBreach, recordBreach } from "../../src/modules/privacy/privacy.ts";
import { addReportLine, stepReportLine } from "../../src/modules/safety/registers.ts";
import { noteRepair, setDevicePrice } from "../../src/modules/safety/device-life.ts";
import { recordEntry, reportIncident } from "../../src/modules/safety/safety.ts";
import { decideLeaveRequest, sendLeaveRequest } from "../../src/modules/scheduling/rosters/rosters.ts";
import { markFreeCare } from "../../src/modules/treatment/free-care.ts";
import { savePoints } from "../../src/modules/treatment/points.ts";
import { keepNote, recordObservation, setVisitRoom, takeVisit } from "../../src/modules/treatment/record.ts";
import { setTarget } from "../../src/modules/treatment/room-time.ts";
import { advanceStage, finishTreatment } from "../../src/modules/treatment/treatment.ts";
import { setVisitDoctor } from "../../src/modules/visits/doctor.ts";
import { pairDisplay } from "../../src/modules/visits/queue/queue.ts";
import { type Actor, key, series, type Team, type timeline, type VisitPlan, visitSteps, wib, type World } from "./life.ts";
import { morningOf } from "./today.ts";

const MIN = 60_000;
/** Home branch and source of each made-up person; NIK and telephone numbers follow the place in the list. */
const PEOPLE: readonly [name: string, birth: string, home: "b1" | "b2", work: string, source?: PatientSource][] = [
  ["Intan Prameswari", "1991-04-18", "b1", "Arsitek", "instagram"], ["Kirana Maheswari", "1988-09-27", "b1", "Pengusaha katering", "referral"],
  ["Anindita Larasati", "1996-01-12", "b1", "Desainer grafis", "tiktok"], ["Shinta Purnamasari", "1984-06-03", "b2", "Guru", "walk_in"],
  ["Farah Nurhaliza", "1993-11-22", "b1", "Karyawan bank", "google"], ["Laksmi Adiningrum", "1979-02-14", "b2", "Notaris", "referral"],
  ["Bella Anggraini", "1998-07-30", "b1", "Mahasiswa", "instagram"], ["Dewanti Kusumastuti", "1987-12-05", "b2", "Dosen", "website"],
  ["Karina Salsabila", "1994-03-08", "b1", "Akuntan", "instagram"], ["Yolanda Prastiwi", "1990-10-19", "b1", "Dokter hewan", "whatsapp"],
  ["Regina Maharani", "1992-05-25", "b2", "Penulis naskah", "tiktok"], ["Citra Wulansari", "1985-08-11", "b1", "Wiraswasta", "referral"],
  ["Nadira Paramitha", "1997-02-28", "b2", "Staf HR", "google"], ["Vania Kartikasari", "1989-06-16", "b1", "Ibu rumah tangga", "walk_in"],
  ["Miranda Oktaviani", "1995-10-07", "b1", "Pramugari", "instagram"], ["Galuh Pratiwi", "1983-01-21", "b2", "Pegawai negeri", "phone"],
  ["Tasya Ramadhani", "1999-09-09", "b1", "Barista", "tiktok"], ["Hesti Rahmawati", "1986-04-02", "b1", "Perencana keuangan", "ads"],
];

export function planEveryState(clinic: World, t: ReturnType<typeof timeline>) {
  const { as, b1, b2 } = clinic;
  const { OWN, MGR, FH, FIN, PH, RO, AP, CS } = clinic.staff;
  const known = clinic.patients.length;
  const ids: Promise<string>[] = [];
  const register = (i: number) => {
    const [name, birth, home, work, source] = PEOPLE[i], branch = home === "b1" ? b1 : b2, o = { branchId: branch };
    return as(clinic.fo[branch], async (db) => {
      const { tenant_id } = (await db.query<{ tenant_id: string }>(`select tenant_id from branches where id = $1`, [branch])).rows[0];
      const sealed = await sealIdentity(db, tenant_id, "nik", `999901${3000000001 + i}`);
      const r = await registerPatient(db, { full_name: name, birth_date: birth, sex: "female", phone: `+62811000096${String(i + 1).padStart(2, "0")}`, identity_type: "nik", religion: "islam", occupation: work, education: "s1",
        marital_status: "kawin", address: `Jl. Contoh Kenanga No. ${i + 2}, Jakarta`, branch_id: branch, guardian: null }, { enc: sealed.enc, bidx: sealed.bidx }, "new");
      if (!r.ok) throw new Error(`demo seed: ${name} was refused (${r.code})`);
      if (source) await recordSource(db, key(), { patientId: r.patientId, source });
      return r.patientId;
    }, o);
  };
  const w: World = Object.assign(Object.create(clinic) as World, {
    patients: [...clinic.patients, ...PEOPLE.map(([, , home]) => ({ home: home === "b1" ? b1 : b2, guardian: null, photos: false }))],
    patient: (i: number) => (i < known ? clinic.patient(i) : (ids[i - known] ??= register(i - known))),
  });
  const who = (name: string) => {
    const i = PEOPLE.findIndex(([n]) => n === name);
    if (i < 0) throw new Error(`demo seed: ${name} is not in PEOPLE`);
    return known + i;
  };
  const steps = visitSteps(w, series(6107)); // a series of its own: the plan of the other visits stays as it was
  const { at: morning, teamAt } = morningOf(w);
  const at = (day: number, hhmm: string) => wib(w.day(day), hhmm);
  const past = (day: number, hhmm: string, run: () => Promise<void>) => { if (at(day, hhmm) <= w.realNow() - MIN && day >= -w.days) t.plan(at(day, hhmm), run); };
  const version = (code: string) => w.services.get(code)!.versionId;
  const id = async (what: string, sql: string, args: unknown[]) => {
    const r = (await w.owner.query<{ id: string }>(sql, args)).rows[0];
    if (!r) throw new Error(`demo seed: ${what} is not there`);
    return r.id;
  };
  const decide = async (type: string, subject: string | null, yes: boolean, why: string) => {
    const a = await id(`the approval ${type}`, `select id from approvals where type = $1 and state = 'pending' and ($2::uuid is null or subject_id = $2) order by requested_at desc limit 1`, [type, subject]);
    await as(OWN, (db) => decideApproval(db, a, yes, why));
  };
  const pdf = (title: string) => ({ fileName: `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`, content: w.pdf(title) });
  const other = (team: Team) => w.teams[team === w.teams[0] ? 1 : 0];
  const morningTeam = (branch: string, hour: number) => w.teams[(branch === b1) === hour < 15 ? 0 : 1];
  const plan = (name: string, service: string, o: Partial<VisitPlan> = {}): VisitPlan => {
    const patient = who(name), branch = w.patients[patient].home;
    return { patient, branch, team: teamAt(branch), service, tender: "transfer", room: 1, ...o };
  };
  const today = (n: number, run: () => Promise<void>) => t.plan(morning(n), run);

  /** Intake, examination with diagnosis codes, plan with these services, all signed. */
  const examined = async (v: VisitPlan, visitId: string, services: { code: string; stage?: number; qty?: number }[], x: { subjective: string; objective: string; assessment: string; icd10: string[] }) => {
    const o = { branchId: v.branch }, doc = v.team.doc;
    await steps.intake(v, visitId);
    await steps.call(v, visitId, w.rooms[v.branch].consult);
    const examId = await steps.openVisitExam(v, visitId);
    await as(doc, (db) => saveExam(db, key(), examId, { subjective: x.subjective, objective: x.objective, assessment: x.assessment, plan_note: "Dijelaskan kepada pasien, evaluasi pada kunjungan berikutnya.", icd10_codes: x.icd10, vitals: { td_sistolik: 116, td_diastolik: 74, nadi: 78 } }), o);
    const before = steps.carePlan.get(v.patient);
    if (before) await as(doc, (db) => closePlan(db, key(), examId, before, "completed"), o);
    const { planId } = await as(doc, (db) => createPlan(db, key(), examId, "Rencana Perawatan", x.assessment), o);
    steps.carePlan.set(v.patient, planId);
    const items: string[] = [];
    for (const s of services) items.push((await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage: s.stage ?? 1, catalog_version_id: version(s.code), qty: s.qty ?? 1 }), o)).itemId);
    const sign = await w.stepUp(doc);
    await as(doc, (db) => signRecord(db, key(), examId, sign.stepUp), { ...o, session: sign.binding });
    return { examId, planId, items };
  };
  const agreed = (v: VisitPlan, visitId: string, planId: string) => steps.consent(v, visitId, planId, null);
  /** Chosen, billed and paid: the treatment may start. */
  const paid = async (v: VisitPlan, visitId: string, planItems: string[], codes: string[]) => {
    await steps.select(v, visitId, planItems.map((planItemId) => ({ planItemId })));
    const b = await steps.bill(v, visitId, codes.map((c) => ({ itemId: w.services.get(c)!.itemId, quantity: 1 })));
    await steps.pay(v, b.invoiceId, b.total);
    await steps.attribute(v, b.invoiceId);
    return b;
  };
  const DRY = { subjective: "Kulit terasa kering dan cepat lelah setelah perjalanan jauh.", objective: "Kulit kering ringan, tanda vital dalam batas normal.", assessment: "Kulit kering.", icd10: ["L85.3"] };
  const ACNE = { subjective: "Jerawat meradang di pipi sejak sebulan.", objective: "Papul dan pustul di kedua pipi, tanpa nodul.", assessment: "Akne vulgaris ringan sampai sedang.", icd10: ["L70.0"] };
  const MELASMA = { subjective: "Flek di pipi bertambah gelap sejak liburan ke pantai.", objective: "Makula kecokelatan simetris di kedua pipi.", assessment: "Melasma.", icd10: ["L81.1"] };

  // ── Today: the rooms ──
  // A drip runs in the treatment room, with its target and a reading.
  const drip = plan("Intan Prameswari", "SVC-INF-VIT", { nurse: true, room: 0 });
  today(222, async () => {
    const visitId = await steps.arrive(drip), o = { branchId: drip.branch }, nurse = drip.team.nurse;
    const { planId, items } = await examined(drip, visitId, [{ code: "SVC-INF-VIT" }], DRY);
    await agreed(drip, visitId, planId);
    await paid(drip, visitId, items, ["SVC-INF-VIT"]);
    today(262, async () => {
      const run = await steps.start(drip, visitId, items[0], "SVC-INF-VIT", nurse);
      await as(nurse, (db) => advanceStage(db, key(), run, "procedure"), o);
      await as(nurse, (db) => recordObservation(db, key(), run, { kind: "start", systolic: 112, diastolic: 72, pulse: 76, drip: 40 }), o);
      await as(nurse, (db) => setTarget(db, key(), run, 45), o);
      today(286, async () => void (await as(nurse, (db) => recordObservation(db, key(), run, { kind: "reading", systolic: 114, diastolic: 74, pulse: 78, drip: 40 }), o)));
    });
  });
  // The nurse took the patient, then handed her to the therapist with a word about her.
  const handed = plan("Bella Anggraini", "SVC-FAC-GLOW", { therapist: true });
  today(230, async () => {
    const visitId = await steps.arrive(handed), o = { branchId: handed.branch }, { nurse, therapist } = handed.team;
    const { planId, items } = await examined(handed, visitId, [{ code: "SVC-FAC-GLOW" }], DRY);
    await agreed(handed, visitId, planId);
    await paid(handed, visitId, items, ["SVC-FAC-GLOW"]);
    today(268, async () => void (await as(nurse, (db) => takeVisit(db, key(), visitId, "take"), o)));
    today(279, async () => void (await as(nurse, (db) => setVisitRoom(db, key(), visitId, undefined, therapist.staffId, { seen: nurse.staffId, note: "Pipi kiri baru sembuh dari jerawat, mohon tekanan ringan di sisi itu." }), o)));
  });
  // Stopped on the table: she became dizzy. The doctor stopped it, the visit is still open.
  const dizzy = plan("Regina Maharani", "SVC-PEEL-BRIGHT");
  today(204, async () => {
    const visitId = await steps.arrive(dizzy), o = { branchId: dizzy.branch }, doc = dizzy.team.doc;
    const { planId, items } = await examined(dizzy, visitId, [{ code: "SVC-PEEL-BRIGHT" }], MELASMA);
    await agreed(dizzy, visitId, planId);
    await paid(dizzy, visitId, items, ["SVC-PEEL-BRIGHT"]);
    today(244, async () => {
      const run = await steps.start(dizzy, visitId, items[0]);
      today(256, async () => void (await as(doc, (db) => finishTreatment(db, key(), run, { outcome: "medical_stop", reason: "Pasien pusing dan pucat, tindakan dihentikan dan pasien dibaringkan" }), o)));
      today(262, async () => void (await as(doc, (db) => keepNote(db, key(), run, "Tindakan dihentikan setelah lapisan pertama. Pasien dibaringkan, tekanan darah 100/65, membaik setelah 10 menit."), o)));
    });
  });

  // ── Today: whose patient ──
  // Waits for a doctor, nobody has her yet; and one the desk gave to the doctor who is not in the consultation room.
  const free = plan("Tasya Ramadhani", "SVC-FAC-ACNE"), given = plan("Yolanda Prastiwi", "SVC-LASER-TONE");
  today(276, async () => void (await steps.intake(free, await steps.arrive(free))));
  today(271, async () => {
    const visitId = await steps.arrive(given);
    await steps.intake(given, visitId);
    await as(w.fo[given.branch], (db) => setVisitDoctor(db, key(), visitId, other(given.team).doc.staffId, null, null), { branchId: given.branch });
  });
  // First the one doctor, then handed to the colleague, who examines her now.
  const passed = plan("Karina Salsabila", "SVC-PEEL-ACNE");
  today(262, async () => {
    const visitId = await steps.arrive(passed), o = { branchId: passed.branch }, mine = passed.team.doc, colleague = other(passed.team).doc;
    await steps.intake(passed, visitId);
    await as(w.fo[passed.branch], (db) => setVisitDoctor(db, key(), visitId, mine.staffId, null, null), o);
    today(272, async () => void (await as(mine, (db) => setVisitDoctor(db, key(), visitId, colleague.staffId, mine.staffId, "Pasien ingin diperiksa dokter yang dulu menanganinya"), o)));
    today(280, async () => {
      const exam = await steps.openVisitExam({ ...passed, team: { ...passed.team, doc: colleague } }, visitId);
      await as(colleague, (db) => saveExam(db, key(), exam, { subjective: ACNE.subjective, objective: "Papul aktif berkurang, bekas kemerahan di pipi.", icd10_codes: ACNE.icd10 }), o);
    });
  });

  // ── Today: the desk ──
  // A discount above the limit of the front office, and a bill to be cancelled: the manager is asked at once.
  const cheaper = plan("Farah Nurhaliza", "SVC-LASER-TONE");
  today(248, async () => {
    const visitId = await steps.arrive(cheaper), o = { branchId: cheaper.branch }, fo = w.fo[cheaper.branch];
    const { planId, items } = await examined(cheaper, visitId, [{ code: "SVC-LASER-TONE" }], MELASMA);
    await agreed(cheaper, visitId, planId);
    await steps.select(cheaper, visitId, [{ planItemId: items[0] }]);
    const patientId = await w.patient(cheaper.patient);
    const { invoiceId } = await as(fo, (db) => openKasirInvoice(db, key(), { patientId, visitId }), o);
    await as(fo, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: w.services.get("SVC-LASER-TONE")!.itemId, quantity: 1, discount: 300_000, why: { reason: "setia", note: "Sudah enam kali laser di sini" } }]), o);
  });
  const twice = plan("Miranda Oktaviani", "SVC-FAC-HYDRA");
  today(252, async () => {
    const visitId = await steps.arrive(twice), o = { branchId: twice.branch };
    const { planId, items } = await examined(twice, visitId, [{ code: "SVC-FAC-HYDRA" }], DRY);
    await agreed(twice, visitId, planId);
    await steps.select(twice, visitId, [{ planItemId: items[0] }]);
    const b = await steps.bill(twice, visitId, [{ itemId: w.services.get("SVC-FAC-HYDRA")!.itemId, quantity: 1 }]);
    await as(w.fo[twice.branch], (db) => requestVoid(db, key(), b.invoiceId, "Pasien meminta diganti Facial Glow"), o);
  });
  // She was sold a cream with her facial and leaves it: the pharmacy still has it on its list.
  const without = plan("Hesti Rahmawati", "SVC-FAC-GLOW", { nurse: true, product: "PRD-NIACIN" });
  today(162, async () => {
    const visitId = await steps.arrive(without), o = { branchId: without.branch }, product = w.products.get("PRD-NIACIN")!;
    const { planId, items } = await examined(without, visitId, [{ code: "SVC-FAC-GLOW" }], DRY);
    await agreed(without, visitId, planId);
    await steps.select(without, visitId, [{ planItemId: items[0] }, { catalogVersionId: product.versionId, quantity: "1" }]);
    const b = await steps.bill(without, visitId, [{ itemId: w.services.get("SVC-FAC-GLOW")!.itemId, quantity: 1 }]);
    await steps.pay(without, b.invoiceId, b.total);
    const [dispensing] = await steps.dispensing(without, visitId);
    await as(w.fo[without.branch], (db) => declineProduct(db, key(), dispensing), o);
    // Material that was not used goes back: the pharmacist still has to look at it.
    const nurse = without.team.nurse;
    const { requestId } = await as(nurse, (db) => requestMaterials(db, key(), { visitId, roomDepotId: w.roomDepot[without.branch], planItemId: items[0], lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "6" }] }), o);
    await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: w.mainDepot[without.branch] }), o);
    await as(nurse, (db) => returnLeftovers(db, key(), requestId, { condition: "unopened", lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "2" }] }), o);
  });

  // ── The weeks before: clinical ──
  /** A visit from the door to the street with one treatment; `during` runs between the start and the end. */
  const treated = async (v: VisitPlan, x: typeof DRY, by: Actor, o2: { during?: (run: string, visitId: string) => Promise<void>; after?: (r: { visitId: string; examId: string; planId: string; run: string }) => Promise<void>; more?: { code: string; stage: number }[]; before?: (r: { visitId: string; planId: string; items: string[] }) => Promise<void>; outcome?: { outcome: "patient_stop"; reason: string } } = {}) => {
    const o = { branchId: v.branch };
    const visitId = await steps.arrive(v);
    const { examId, planId, items } = await examined(v, visitId, [{ code: v.service }, ...(o2.more ?? [])], x);
    if (o2.before) await o2.before({ visitId, planId, items });
    await agreed(v, visitId, planId);
    await paid(v, visitId, [items[0]], [v.service]);
    const run = await steps.start(v, visitId, items[0], v.service, by);
    t.plan(Date.now() + 40 * MIN, async () => {
      if (o2.during) await o2.during(run, visitId);
      await as(by, (db) => finishTreatment(db, key(), run, o2.outcome ?? { outcome: "completed" }), o);
      await o2.after?.({ visitId, examId, planId, run });
      t.plan(Date.now() + 6 * MIN, async () => void (await steps.close(v, visitId)));
    });
    return { visitId, examId, planId, items, run };
  };
  const planAt = (name: string, service: string, hour: number, o: Partial<VisitPlan> = {}) => { const p = plan(name, service, o); return { ...p, team: morningTeam(p.branch, hour) }; };

  // A plan for two treatments; she agrees to one and refuses the other in writing. The doctor had explained both.
  past(-15, "10:20", async () => {
    const v = planAt("Laksmi Adiningrum", "SVC-FAC-HYDRA", 10), o = { branchId: v.branch }, doc = v.team.doc;
    await treated(v, DRY, v.team.nurse, {
      more: [{ code: "SVC-INJ-TOXIN", stage: 1 }],
      before: async ({ visitId, planId, items }) => {
        const text = await as(doc, (db) => consentText(db, visitId, planId), o);
        if (text.base_hash) await as(doc, (db) => confirmExplanation(db, key(), { visitId, planId, baseHash: text.base_hash! }), o);
        const parts = await as(doc, (db) => refusalParts(db, visitId, planId), o), reason = "Ingin membicarakan dulu dengan keluarga";
        await as(doc, (db) => refuseTreatment(db, key(), { visitId, planId, items: [items[1]], reason, signer: "patient", shown: refusalText(parts, [items[1]], reason), signature: w.signature }), o);
      },
      after: async ({ examId }) => {
        t.plan(at(-14, "11:10"), async () => {
          const s = await w.stepUp(doc);
          await as(doc, (db) => addRecordAddendum(db, key(), examId, "Pasien menelepon: mempunyai riwayat kebas ringan di dahi setelah suntikan di klinik lain tahun lalu.", "Informasi baru dari pasien", s.stepUp), { ...o, session: s.binding });
        });
      },
    });
  });
  // She agreed, then changed her mind before the treatment and went home; her consent is withdrawn.
  past(-9, "16:10", async () => {
    const v = planAt("Nadira Paramitha", "SVC-PEEL-BRIGHT", 16), o = { branchId: v.branch };
    const visitId = await steps.arrive(v);
    const { planId } = await examined(v, visitId, [{ code: "SVC-PEEL-BRIGHT" }], MELASMA);
    const text = await as(v.team.doc, (db) => consentText(db, visitId, planId), o);
    const { consentId } = await as(v.team.doc, (db) => captureConsent(db, key(), { visitId, planId, signer: "patient", expectedHash: text.content_hash, signature: w.signature }), o);
    const b = await steps.bill(v, visitId, [{ itemId: w.services.get("SVC-KONSUL")!.itemId, quantity: 1 }]);
    await steps.pay(v, b.invoiceId, b.total);
    t.plan(Date.now() + 15 * MIN, async () => void (await as(v.team.doc, (db) => withdrawConsent(db, key(), consentId, "Pasien menunda karena akan ada acara keluarga"), o)));
    t.plan(Date.now() + 25 * MIN, async () => void (await steps.close(v, visitId)));
  });
  // She asked to stop halfway: it counts as given.
  past(-7, "13:20", async () => {
    const v = planAt("Vania Kartikasari", "SVC-FAC-ACNE", 13);
    await treated(v, ACNE, v.team.therapist, { outcome: { outcome: "patient_stop", reason: "Pasien harus menjemput anak, meminta tindakan dihentikan" } });
  });
  // A finished drip, and the second one two weeks later: the doctor writes how the plan goes.
  for (const [day, hhmm, second] of [[-26, "11:20", false], [-12, "11:40", true]] as const)
    past(day, hhmm, async () => {
      const v = planAt("Kirana Maheswari", "SVC-INF-VIT", 11, { nurse: true }), o = { branchId: v.branch }, nurse = v.team.nurse;
      const seen = (run: string, x: Parameters<typeof recordObservation>[3]) => as(nurse, (db) => recordObservation(db, key(), run, x), o);
      await treated(v, DRY, nurse, {
        during: async (run) => {
          await seen(run, { kind: "start", systolic: 118, diastolic: 76, pulse: 80, drip: 40 });
          await seen(run, { kind: "reading", systolic: 116, diastolic: 74, pulse: 78, drip: 40, ...(second ? { complaint: "Sedikit dingin di lengan" } : {}) });
          await seen(run, { kind: "end", systolic: 114, diastolic: 72, pulse: 76 });
        },
      });
    });
  // Points of an injection: marked on the face by the doctor, written down with their dose.
  past(-11, "17:10", async () => {
    const v = planAt("Galuh Pratiwi", "SVC-INJ-TOXIN", 17), o = { branchId: v.branch }, doc = v.team.doc, face = [[420, 200, "Dahi kiri"], [580, 200, "Dahi kanan"], [500, 280, "Antara alis"]] as const;
    await treated(v, { ...DRY, subjective: "Garis dahi terlihat saat berbicara.", assessment: "Garis ekspresi dahi.", icd10: ["L98.8"] }, doc, {
      during: async (run) => void (await as(doc, (db) => savePoints(db, key(), run, face.map(([x, y, label]) => ({ template: "face_front", x, y, label, dose_micro: 4_000_000, dose_unit: "unit" })), 0), o)),
    });
  });
  // The same plan at the second visit: what changed since the first, and the marks on the face.
  past(-29, "10:10", async () => {
    const v = planAt("Dewanti Kusumastuti", "SVC-PEEL-ACNE", 10), o = { branchId: v.branch };
    const { planId } = await treated(v, ACNE, v.team.doc, { more: [{ code: "SVC-PEEL-ACNE", stage: 2 }] });
    past(-10, "10:30", async () => {
      const doc = planAt("Dewanti Kusumastuti", "SVC-PEEL-ACNE", 10).team.doc, visitId = await steps.arrive(v);
      await steps.intake(v, visitId);
      const examId = await steps.openVisitExam({ ...v, team: { ...v.team, doc } }, visitId);
      await as(doc, (db) => saveExam(db, key(), examId, { subjective: "Jerawat berkurang, tidak ada yang baru sejak seminggu.", objective: "Dua papul di pipi kiri, kulit tidak mengelupas.", assessment: ACNE.assessment, plan_note: "Lanjut tahap kedua.", icd10_codes: ACNE.icd10 }), o);
      await as(doc, (db) => setMark(db, key(), examId, { template: "face_front", layer: "keluhan", x: 360, y: 550, label: "Papul" }), o);
      await as(doc, (db) => addEvaluation(db, key(), examId, { plan_id: planId, stage: 1, result: "better", next_step: "Tahap kedua dua minggu lagi, sabun wajah tetap dipakai" }), o);
      const s = await w.stepUp(doc);
      await as(doc, (db) => signRecord(db, key(), examId, s.stepUp), { ...o, session: s.binding });
      const b = await steps.bill(v, visitId, [{ itemId: w.services.get("SVC-KONSUL")!.itemId, quantity: 1 }]);
      await steps.pay(v, b.invoiceId, b.total);
      await steps.close(v, visitId);
    });
  });
  // A complaint after a facial (fill.ts adds the photo, once the text of the photo consent is published); the clinic repeats the treatment without a bill.
  past(-17, "13:15", async () => {
    const v = planAt("Anindita Larasati", "SVC-FAC-GLOW", 13, { nurse: true }), o = { branchId: v.branch };
    await treated(v, DRY, v.team.nurse);
    past(-16, "09:25", async () => {
      const patientId = await w.patient(v.patient), nurse = morningTeam(v.branch, 9).nurse;
      const { taskId } = await as(nurse, (db) => flagComplaint(db, key(), { patientId, kind: "klinis", source: "staff_flag", summary: "Kulit pipi masih kusam di sisi kiri, area kiri terlewat saat masker diangkat", triage: "hijau", branchId: v.branch }), o);
      past(-13, "10:15", async () => {
        const again = { ...v, team: morningTeam(v.branch, 10) }, doer = again.team.nurse, visitId = await steps.arrive(again);
        const { planId, items } = await examined(again, visitId, [{ code: "SVC-FAC-GLOW" }], DRY);
        await agreed(again, visitId, planId);
        await steps.select(again, visitId, [{ planItemId: items[0] }]);
        await as(doer, (db) => markFreeCare(db, key(), visitId, items[0], { complaintId: taskId }), o);
        const run = await steps.start(again, visitId, items[0], "SVC-FAC-GLOW", doer);
        t.plan(Date.now() + 45 * MIN, async () => {
          await as(doer, (db) => finishTreatment(db, key(), run, { outcome: "completed" }), o);
          await steps.close(again, visitId);
        });
      });
    });
  });

  // ── The weeks before: pharmacy ──
  // A cream for three months, taken month by month; the second one is asked for today, and a copy of the prescription was made.
  past(-34, "17:30", async () => {
    const v = planAt("Citra Wulansari", "SVC-KONSUL", 17), o = { branchId: v.branch }, doc = v.team.doc;
    const visitId = await steps.arrive(v);
    await examined(v, visitId, [{ code: "SVC-PEEL-BRIGHT" }], MELASMA);
    const { prescriptionId } = await as(doc, (db) => createPrescription(db, key(), visitId), o);
    const { itemId } = await as(doc, (db) => addPrescriptionItem(db, key(), prescriptionId, { catalogVersionId: w.products.get("OBT-TRET")!.versionId, quantity: "1", signa: "Oles tipis malam hari, dua kali seminggu lebih dulu", externalUse: true, supplyDays: 30, repeats: 2 }), o);
    const s = await w.stepUp(doc);
    await as(doc, (db) => signPrescription(db, key(), prescriptionId, s.stepUp), { ...o, session: s.binding });
    const [dispensing] = await steps.dispensing(v, visitId);
    const b = await steps.bill(v, visitId, [{ itemId: w.services.get("SVC-KONSUL")!.itemId, quantity: 1 }, { itemId: w.products.get("OBT-TRET")!.itemId, quantity: 1, dispensingId: dispensing }]);
    await steps.pay(v, b.invoiceId, b.total);
    await steps.prepare(v, dispensing);
    await steps.hand(v, dispensing);
    await as(PH, (db) => makeCopy(db, key(), dispensing, "arsip"), o);
    await steps.close(v, visitId);
    today(118, async () => void (await as(PH, (db) => requestPickup(db, key(), itemId, { quantity: 1, changed: { allergy: false, pregnancy: false, side_effects: false } }), o)));
  });
  // Unused gauze came back sealed and lies in the store again.
  past(-3, "11:30", async () => {
    const v = planAt("Shinta Purnamasari", "SVC-FAC-HYDRA", 11, { nurse: true }), o = { branchId: v.branch }, nurse = v.team.nurse;
    await treated(v, DRY, nurse, { during: async (_run, visitId) => {
      const { requestId } = await as(nurse, (db) => requestMaterials(db, key(), { visitId, roomDepotId: w.roomDepot[v.branch], lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "5" }] }), o);
      await as(PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: w.mainDepot[v.branch] }), o);
      const more = await as(nurse, (db) => requestMaterials(db, key(), { visitId, roomDepotId: w.roomDepot[v.branch], lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "2" }] }), o);
      await as(PH, (db) => issueMaterials(db, key(), more.requestId, { fromDepotId: w.mainDepot[v.branch] }), o);
      const { returnIds } = await as(nurse, (db) => returnLeftovers(db, key(), requestId, { condition: "unopened", lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "5" }] }), o);
      for (const r of returnIds) await as(PH, (db) => decideReturn(db, key(), r, "usable", w.mainDepot[v.branch]), o);
      // One roll fell on the floor: it goes to the waste, not to the shelf.
      const { returnIds: dirty } = await as(nurse, (db) => returnLeftovers(db, key(), more.requestId, { condition: "damaged", lines: [{ itemId: w.stock.get("MAT-GAUZE")!, quantity: "1" }] }), o);
      for (const r of dirty) await as(PH, (db) => decideReturn(db, key(), r, "waste", null), o);
    } });
  });

  // ── The desk and the money ──
  // A debt nobody could collect any more: the owner writes it off.
  past(-47, "09:20", async () => {
    const v = { ...planAt("Galuh Pratiwi", "SVC-FAC-HYDRA", 9), tender: "transfer" as const };
    t.script(Date.now() + 1, steps.withAddition(v, "SVC-PEEL-BRIGHT", null));
    past(-5, "10:10", async () => {
      const debt = await id("the old debt", `select id from receivables where patient_id = $1 and state = 'open'`, [await w.patient(v.patient)]);
      await as(OWN, (db) => writeOffAsOwner(db, key(), debt, "Pasien pindah ke luar negeri, tiga kali dihubungi tanpa jawaban"));
    });
  });
  past(-20, "11:15", async () => {
    await as(OWN, (db) => setBranchPrice(db, { itemId: w.services.get("SVC-FAC-GLOW")!.itemId, branchId: b2, price: 625_000, effectiveFrom: new Date(at(16, "00:00")), reason: "Harga khusus Menteng mulai bulan depan" }));
    await as(OWN, (db) => setPackageSharing(db, key(), w.packages.glow.itemId, true, "Paket boleh dipakai ibu dan anak"));
  });
  // Mother and daughter use one package.
  past(-18, "14:05", async () => {
    const v = planAt("Vania Kartikasari", "SVC-FAC-GLOW", 14), o = { branchId: v.branch };
    const sale = await steps.bill(v, null, [{ itemId: w.packages.glow.itemId, quantity: 1 }]);
    await steps.pay(v, sale.invoiceId, sale.total);
    await steps.attribute(v, sale.invoiceId);
    const pkg = await id("the shared package", `select id from packages where invoice_id = $1`, [sale.invoiceId]), friend = await w.patient(who("Tasya Ramadhani"));
    await as(w.fo[v.branch], (db) => addBeneficiary(db, key(), pkg, friend, "Anak pasien"), o);
  });
  // Pay (hours.ts marks the attendance of two whole months in a long life): the month before the last is paid; the last one waits for its commission.
  const starts = Array.from({ length: w.days }, (_, i) => i - w.days + 1).filter((d) => w.day(d).endsWith("-01"));
  if (w.days > 84) for (const d of starts.slice(-2, -1)) {
    const period = w.day(d - 1).slice(0, 7);
    past(d + 6, "10:30", async () => {
      const m = await as(FIN, (db) => payMonth(db, period));
      await as(FIN, (db) => sendSheet(db, key(), period, m.seen));
      t.plan(Date.now() + 90 * MIN, async () => {
        await decide("pay_sheet", null, true, "Sudah diperiksa");
        const sheet = await id("the pay sheet", `select id from pay_sheets where period_key = $1 and state = 'approved'`, [period]);
        await as(FIN, (db) => paySheet(db, key(), sheet, "transfer"));
      });
    });
  }

  // ── Stock and devices ──
  past(-8, "13:40", async () => {
    const o = { branchId: b1 }, batch = await id("gauze to send", `select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id where b.item_id = $1 and h.depot_id = $2 and h.quantity >= 20 and b.state = 'active' order by b.expiry desc limit 1`, [w.stock.get("OBT-KLIN"), w.mainDepot[b1]]).catch(() => null);
    if (!batch) return;
    const { transferId } = await as(PH, (db) => sendToBranch(db, key(), { fromDepotId: w.mainDepot[b1], toBranchId: b2, lines: [{ batchId: batch, quantity: "2" }] }), o);
    await as(PH, (db) => noteRequest(db, key(), transferId, { shortage: "urgent", requestNo: "SPM-MNT-014", requestedOn: w.day(-8), pharmacistName: "Apoteker cabang Menteng" }), o);
    t.plan(at(-7, "10:20"), async () => {
      const [line] = (await as(PH, (db) => getTransfer(db, transferId), { branchId: b2 })).lines;
      await as(PH, (db) => receiveChecked(db, key(), transferId, { depotId: null, checked: true, lines: [{ lineId: line.id, good: "2", damaged: "0" }] }), { branchId: b2 });
    });
  });
  past(-33, "09:15", async () => {
    const o = { branchId: b1 };
    const { entryId } = await as(MGR, (db) => recordEntry(db, key(), b1, { kind: "maintenance", performedOn: w.day(-33), deviceId: w.laser, result: "ok", performerName: "Teknisi CV Servis Alat Sintetis" }), o);
    await as(MGR, (db) => noteRepair(db, key(), b1, { entryId, parts: "Filter udara dan selang pendingin", file: { name: "berita-acara-servis.pdf", content: w.pdf("Berita acara servis") } }), o);
  });
  past(-31, "14:30", async () => void (await as(FIN, (db) => setDevicePrice(db, key(), w.laser, { price: 480_000_000, installment: 14_500_000, installmentDay: 10, installmentUntil: w.day(700) }))));
  for (const [branch, label] of [[b1, "Layar antrean lobi"], [b2, "Layar antrean lantai 1"]] as const) past(-30, "08:20", async () => void (await as(MGR, (db) => pairDisplay(db, key(), branch, label), { branchId: branch })));

  // ── Safety and privacy ──
  // A reaction that had to be reported outside the clinic.
  past(-22, "15:45", async () => {
    const o = { branchId: b1 }, nurse = morningTeam(b1, 15).nurse;
    const { incidentId } = await as(nurse, (db) => reportIncident(db, key(), b1, { classification: "knc", occurredAt: new Date(Date.now() - 20 * MIN).toISOString(), summary: "Label dua ampul tertukar di baki, diketahui sebelum dipakai", immediateResponse: "Baki dikosongkan, kedua ampul dipisahkan dan dicatat" }), o);
    const { lineId } = await as(FH, (db) => addReportLine(db, key(), incidentId, { channel: "bpom_obat", recipient: "Badan POM (contoh)", dueOn: w.day(-18), batchNo: "HA-KMG-01" }), o);
    past(-20, "09:50", async () => void (await as(FH, (db) => stepReportLine(db, key(), incidentId, lineId as string, { step: "send", sentOn: w.day(-20), reference: "LAP-DEMO-07" }), o)));
  });
  // A message with a schedule went to the wrong number: looked into, told, closed; a newer one is still being looked into.
  past(-25, "11:35", async () => {
    const { breachId } = await as(OWN, (db) => recordBreach(db, key(), { awareAt: new Date(Date.now() - 50 * MIN), description: "Pengingat janji satu pasien terkirim ke nomor pasien lain karena salah ketik nomor.", affectedCount: 1, dataCategories: "Nama depan dan jam janji" }));
    past(-24, "10:05", async () => {
      await as(OWN, (db) => assessBreach(db, key(), breachId, "Satu pengingat salah kirim, penerima sudah menghapus pesan. Nomor diperbaiki hari itu juga."));
      await as(OWN, (db) => addNotice(db, key(), breachId, { recipientKind: "data_subjects", recipient: "Pasien yang terdampak", sentAt: new Date(Date.now() - 30 * MIN), channel: "Telepon dan surat", contentSummary: "Pemberitahuan salah kirim dan langkah perbaikan", ...pdf("Pemberitahuan kepada pasien") }));
      await as(OWN, (db) => concludeBreach(db, key(), breachId, true, null));
    });
  });
  past(-1, "15:25", async () => void (await as(OWN, (db) => recordBreach(db, key(), { awareAt: new Date(Date.now() - 35 * MIN), description: "Lembar jadwal ruang tertinggal di meja tunggu selama setengah jam.", affectedCount: 6, dataCategories: "Nama dan jam janji" }))));

  // ── People ──
  // What a patient asks for, and who spoke to her last.
  past(-4, "16:35", async () => {
    for (const [name, wish, note] of [["Laksmi Adiningrum", { closedRoom: true, noCalls: true, reminder: "whatsapp", special: true }, "Tidak ingin namanya dipanggil keras"], ["Citra Wulansari", { closedRoom: false, noCalls: false, reminder: "phone", special: false }, "Lebih suka ditelepon setelah jam kantor"]] as const) {
      const branch = w.patients[who(name)].home, o = { branchId: branch }, patientId = await w.patient(who(name));
      await as(MGR, (db) => setPatientWishes(db, key(), patientId, branch, null, { staffId: null, ...wish, note }), o);
      await as(w.fo[branch], (db) => addContact(db, key(), patientId, branch, { channel: "phone", result: name.startsWith("Laksmi") ? "dijawab" : "minta_dihubungi_lagi", nextOn: name.startsWith("Laksmi") ? null : w.day(0), note: "Menanyakan kabar setelah kunjungan terakhir" }), o);
    }
  });
  // More rights are asked for and wait for the owner; people of the office ask for days off.
  past(-2, "10:20", async () => void (await as(AP, (db) => assignRole(db, CS.staffId, "marketing"))));
  for (const [actor, day, from, to, note, yes] of [[PH, -13, 9, 10, "Menghadiri pelatihan apoteker", true], [w.fo[b1], -11, 13, 13, "Mengantar orang tua berobat", true], [RO, -3, 0, 1, "Mengurus surat kendaraan", true], [w.teams[1].bc, -4, 21, 22, "Keperluan keluarga", null], [w.teams[0].doc, -10, 24, 25, "Seminar kedokteran estetika", true], [w.teams[1].therapist, -12, 27, 27, "Wisuda adik", false]] as const)
    past(day, "18:15", async () => {
      const branch = actor === w.fo[b1] || actor === w.teams[0].doc || actor === PH || actor === RO ? b1 : b2, o = { branchId: branch };
      const req = await as(actor, (db) => sendLeaveRequest(db, { branchId: branch, kind: "leave", from: w.day(from), to: w.day(to), note }), o);
      if (yes !== null) t.plan(Date.now() + 70 * MIN, async () => void (await as(MGR, (db) => decideLeaveRequest(db, req, yes, yes ? null : "Hari itu sudah ada dua orang cuti"), o)));
    });
  // The owner asks for a copy of all data of the clinic; the worker makes it.
  today(96, async () => {
    const s = await w.stepUp(OWN);
    await as(OWN, (db) => requestTenantExport(db, key(), s.stepUp), { session: s.binding });
  });
}
