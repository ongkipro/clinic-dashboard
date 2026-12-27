// More of the clinic for a demo: patients, leads and messages, schedule, clinical, complaints. Every step runs the real command of the app at its own hour of the clock.
// The people are new ones (content/more-front.json), so nobody of the other plans is touched. Two of them have a whole history to open: Nirmala Puspadewi and Raka Wirawan.
import { flagComplaint, type FlagInput, noteComplaint, type Outcome, resolveComplaint, takeComplaint } from "../../src/modules/clinical/complaints/complaints.ts";
import { addComplaintContact, type ContactChannel, followedComplaint, setComplaintSubject } from "../../src/modules/clinical/complaints/followed.ts";
import { setMainDoctor } from "../../src/modules/clinical/doctors/doctors.ts";
import { addPlanItem, createPlan, decideAllergy, examSheet, saveExam, setMark } from "../../src/modules/clinical/exam/exam.ts";
import { NO_ALLERGY, openIntake, saveIntake, sendIntake, type SkinChip } from "../../src/modules/clinical/intake/intake.ts";
import { setGoals, setPlanDetails } from "../../src/modules/clinical/plans/plans.ts";
import { signRecord } from "../../src/modules/clinical/records/records.ts";
import { saveRoutine } from "../../src/modules/clinical/routine/routine.ts";
import { type ContactResult, createLead, type LeadSource, type LostReason, recordLeadContact, setLeadStage, updateLead } from "../../src/modules/crm/leads/leads.ts";
import { recordSurvey, type SurveyScore } from "../../src/modules/crm/surveys/surveys.ts";
import { inboundText } from "../../src/modules/messaging/inbox/fixtures.ts";
import { inboxList, receiveMetaWebhook, saveTemplate, sendInboxMessage, updateConversation } from "../../src/modules/messaging/inbox/inbox.ts";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../src/modules/messaging/inbox/mock.ts";
import { addNote, saveQuickReply } from "../../src/modules/messaging/inbox/replies.ts";
import { reserveSession } from "../../src/modules/packages/packages.ts";
import { currentText, grantConsent, withdrawConsent } from "../../src/modules/patients/consents/consents.ts";
import { mergePatients, unmergePatients } from "../../src/modules/patients/merge/merge.ts";
import { completePatient, editSnapshot, getPatient, registerCaller, registerPatient, type RegistrationFields, sealIdentity } from "../../src/modules/patients/patients.ts";
import { reportDevice, saveDeviceCard } from "../../src/modules/safety/devices.ts";
import { recordQuality } from "../../src/modules/safety/quality.ts";
import { handleIncident, type IncidentClass, recordEntry, reportIncident, setSchedule } from "../../src/modules/safety/safety.ts";
import { confirmAttendance, noteUnanswered, reschedule } from "../../src/modules/scheduling/appointments/appointments.ts";
import { book, type BookingChannel, type Slot, slots } from "../../src/modules/scheduling/booking/booking.ts";
import { addLeave, sendLeaveRequest } from "../../src/modules/scheduling/rosters/rosters.ts";
import { addToWaitlist } from "../../src/modules/scheduling/waitlist/waitlist.ts";
import { askControl, signNote } from "../../src/modules/treatment/record.ts";
import { addSpot, recordSpot } from "../../src/modules/treatment/test-spots.ts";
import content from "./content/more-front.json";
import { key, series, type timeline, type VisitPlan, visitSteps, wib, type World } from "./life.ts";
import { morningOf } from "./today.ts";

type Visit = {
  day: number; at?: string; service?: string; product?: string; buys?: "laser"; uses?: "laser"; consult?: boolean; complaint?: string; chips?: string[]; seen?: string; s?: string; o?: string; a?: string; p?: string;
  note?: string; score?: number; marks?: [number, number, string][]; spot?: boolean; control?: boolean;
};
type Person = {
  key: string; name: string; sex: string; birth: string; phone: string; nik: string; religion: string; work: string; education: string; marital: string; address: string; branch: string; allergy?: string; guardian?: string;
  doctor?: "wish" | "plan"; marketing?: "in_person" | "whatsapp"; stops?: string; goals?: { hope: string; budget_month: number };
  plan?: { title: string; condition: string; items: [string, number, number][]; expected: string; weeks: Record<string, number> };
  visits: Visit[]; routine?: { note: string; lines: [string, number, number, string, string][] };
};
type Lead = {
  name: string; sex: string; birth: string; phone: string; branch: string; source: string; day: number; at?: number; wants: string; end: "new" | "contacted" | "booked" | "arrived" | "converted" | "lost";
  visit?: number; books?: number[]; result?: string; next?: number; reason?: string; note?: string;
};
type Talk = { no: string; name: string; branch: string; day: number; time?: string; at?: number; end: "open" | "answered" | "closed"; assign?: boolean; labels?: string[]; note?: string; say: ["in" | "out", number, string][] };
type Complaint = {
  who: string; day: number; at?: number | string; kind: FlagInput["kind"]; source: FlagInput["source"]; triage?: FlagInput["triage"]; category?: FlagInput["category"]; text: string;
  done?: [Outcome, string]; about?: "tindakan" | "produk"; call?: [ContactChannel, boolean, string, number];
};
type Incident = { branch: string; day: number; time?: string; at?: number; cls: IncidentClass; who?: string; text: string; act: string; look?: string; cause?: string; fix?: string };
const { people, leads, talks, replies, templates, complaints, incidents } = content as unknown as {
  people: Person[]; leads: Lead[]; talks: Talk[]; replies: [string | null, string, string][]; templates: [string, string, number, string][]; complaints: Complaint[]; incidents: Incident[];
};

const MIN = 60_000;
const hourOf = (at: number) => new Date(at + 7 * 3_600_000).getUTCHours();

export function planMoreFront(clinic: World, t: ReturnType<typeof timeline>) {
  const { as, b1, b2 } = clinic;
  const { OWN, MGR, FH, CS, MKT, PH, RO } = clinic.staff;
  const known = clinic.patients.length;
  const visiting = leads.filter((l) => l.visit !== undefined || l.books);
  const names = [...people.map((p) => p.key), ...visiting.map((l) => l.name)];
  const place = (code: string) => (code === "KMG" ? b1 : b2);
  const ids: Promise<string>[] = [];
  let tenant = "";
  /** Number i of the new people, on file from the day the clinic first hears of the person. */
  const register = async (i: number): Promise<string> => {
    tenant ||= (await clinic.owner.query<{ id: string }>(`select tenant_id as id from branches where id = $1`, [b1])).rows[0].id;
    const p = people[i];
    if (!p) return caller(visiting[i - people.length]);
    const branch = place(p.branch);
    const fields: RegistrationFields = {
      full_name: p.name, birth_date: p.birth, sex: p.sex as "female", phone: p.phone, identity_type: "nik", religion: p.religion, occupation: p.work, education: p.education, marital_status: p.marital, address: p.address,
      branch_id: branch, guardian: p.guardian ? { name: p.guardian, relation: "ibu", phone: p.phone, document: "kartu_keluarga" } : null,
    };
    const got = await as(clinic.fo[branch], async (db) => {
      const sealed = await sealIdentity(db, tenant, "nik", p.nik);
      return registerPatient(db, fields, { enc: sealed.enc, bidx: sealed.bidx }, "new");
    }, { branchId: branch });
    if (!got.ok) throw new Error(`demo seed: ${p.name} was not registered (${got.code})`);
    return got.patientId;
  };
  /** Somebody new on the telephone or in a chat: name, birth date and number only. */
  const caller = async (p: Pick<Lead, "name" | "birth" | "sex" | "phone" | "branch">) => {
    const branch = place(p.branch);
    const got = await as(clinic.fo[branch], (db) => registerCaller(db, key(), { full_name: p.name, birth_date: p.birth, sex: p.sex, phone: p.phone, branch_id: branch }, "new"), { branchId: branch });
    if (!got.ok) throw new Error(`demo seed: ${p.name} was not registered (${got.code})`);
    return got.patientId;
  };
  /** The clinic as the steps of a visit see it: with the new people behind the ones of the seed. */
  const w: World = Object.assign(Object.create(clinic) as World, {
    patients: [...clinic.patients, ...names.map((n, i) => ({ home: place((people[i] ?? visiting[i - people.length]).branch), guardian: people[i]?.guardian ?? null, photos: false }))],
    patient: (i: number) => (i < known ? clinic.patient(i) : (ids[i - known] ??= register(i - known))),
  });
  const number = (who: string) => {
    const i = names.indexOf(who);
    if (i < 0) throw new Error(`demo content: ${who} is not in more-front.json`);
    return known + i;
  };
  const steps = visitSteps(w, series(8123)); // a series of its own: the plan of the other visits stays as it was
  const { end, at: morning, scale } = morningOf(w);
  const at = (day: number, hhmm: string) => wib(w.day(day), hhmm);
  const teamAt = (branch: string, when: number) => w.teams[(branch === b1) === hourOf(when) < 15 ? 0 : 1];
  const version = (code: string) => w.services.get(code)!.versionId;
  /** Everything here is paid by transfer: the drawer and the terminal are counted by life.ts. */
  const visit = (patient: number, branch: string, when: number, service: string, o: Partial<VisitPlan> = {}): VisitPlan => ({ patient, branch, team: teamAt(branch, when), service, tender: "transfer", room: 1, ...o });

  /** Books one of the free hours of a day; `pick` chooses among them. Null when the day has none, or when somebody else was faster. */
  const reserve = async (patient: number, branch: string, service: string, day: number, pick: (free: Slot[]) => Slot | undefined, channel: BookingChannel = "whatsapp", staffId: string | null = null) => {
    const fo = clinic.fo[branch], o = { branchId: branch }, patientId = await w.patient(patient);
    const s = pick(await as(fo, (db) => slots(db, { branchId: branch, versionId: version(service), date: w.day(day), staffId }), o));
    if (!s) return null;
    try {
      const { appointmentId } = await as(fo, (db) => book(db, key(), { branchId: branch, patientId, versionId: version(service), startsAt: s.startsAt, staffId: s.staffId, channel }), o);
      return { appointmentId, start: s.startsAt.getTime() };
    } catch (e) {
      if ((e as { reason?: string }).reason !== "slot_taken") throw e;
      return null;
    }
  };
  /** The first of these days with a free hour. Today only hours that are still to come, spread over the rest of the day by `turn`. */
  const reserveSoon = async (patient: number, branch: string, service: string, days: number[], turn: number, channel?: BookingChannel, staffId: string | null = null) => {
    for (const d of days) {
      const got = await reserve(patient, branch, service, d, (free) => {
        const left = free.filter((s) => s.startsAt.getTime() > end + 25 * MIN);
        return left[Math.floor(((turn % 5) / 5) * left.length)];
      }, channel, staffId);
      if (got) return got;
    }
    return null;
  };

  // ── The people with a history ──
  const plans = new Map<string, { planId: string; items: Map<string, string[]> }>();
  const packages = new Map<string, string>();
  const spots = new Map<string, string>();
  async function* session(p: Person, x: Visit): AsyncGenerator<number, void> {
    const branch = place(p.branch), o = { branchId: branch }, first = x === p.visits[0], last = x === p.visits.at(-1);
    const v = visit(number(p.key), branch, at(x.day, x.at ?? "13:25"), x.service ?? "SVC-KONSUL", { ...(x.product ? { product: x.product } : {}) });
    const { doc, bc } = v.team, fo = clinic.fo[branch];
    const visitId = await steps.arrive(v), patientId = await w.patient(v.patient);
    yield 6;
    const { intakeId } = await as(bc, (db) => openIntake(db, key(), visitId), o);
    const saved = await as(bc, (db) => saveIntake(db, key(), intakeId, { complaint: x.complaint!, facts: first ? [{ kind: "allergy", value: p.allergy ?? NO_ALLERGY }] : [], observation: { chips: x.chips as SkinChip[], note: x.seen! } }), o);
    if (!saved.ok) throw new Error(`demo seed intake refused: ${saved.code}`);
    if (first && p.goals) await as(bc, (db) => setGoals(db, intakeId, p.goals!), o);
    await as(bc, (db) => sendIntake(db, key(), intakeId), o);
    if (first && p.marketing)
      await as(fo, async (db) => {
        const got = await grantConsent(db, key(), { patientId, purpose: "marketing_wa", textId: (await currentText(db, "marketing_wa"))!.id, channel: p.marketing! });
        if (!got.ok) throw new Error(`demo seed: consent refused (${got.code})`);
        if (p.stops) t.plan(at(-5, "17:40"), async () => void (await as(fo, (d) => withdrawConsent(d, key(), { consentId: got.consentId, channel: "whatsapp", reason: p.stops! }), o)));
      }, o);
    yield 8;
    await steps.call(v, visitId, w.rooms[branch].consult);
    const examId = await steps.openVisitExam(v, visitId);
    yield 9;
    if (first && p.allergy) {
      const c = (await as(doc, (db) => examSheet(db, visitId), o)).cautions[0];
      await as(doc, (db) => decideAllergy(db, key(), visitId, c.fact_id, { decision: "confirmed" }, c.shown), o);
    }
    await as(doc, (db) => saveExam(db, key(), examId, { subjective: x.s, objective: x.o, assessment: x.a, plan_note: x.p }), o);
    for (const [mx, my, label] of x.marks ?? []) await as(doc, (db) => setMark(db, key(), examId, { template: "face_front", layer: "pemeriksaan", x: mx, y: my, label }), o);
    if (first) {
      const { planId } = await as(doc, (db) => createPlan(db, key(), examId, p.plan!.title, p.plan!.condition), o);
      const items = new Map<string, string[]>();
      const days: Record<string, number> = {}; // four weeks between the sessions of a course
      for (const [code, qty, stage] of p.plan!.items) {
        const { itemId } = await as(doc, (db) => addPlanItem(db, key(), examId, planId, { stage, catalog_version_id: version(code), qty }), o);
        items.set(code, [...(items.get(code) ?? []), itemId]);
        if (code.startsWith("SVC-") && qty > 1) days[itemId] = 28;
      }
      await as(doc, (db) => setPlanDetails(db, key(), examId, planId, { expected_result: p.plan!.expected, stage_weeks: p.plan!.weeks, session_days: days }), o);
      plans.set(p.key, { planId, items });
    }
    if (spots.has(p.key) && x.service?.startsWith("SVC-LASER")) {
      await as(doc, (db) => recordSpot(db, key(), spots.get(p.key)!, { result: "safe", note: "Kulit tenang, tidak ada bekas" }), o);
      spots.delete(p.key);
    }
    const signature = await w.stepUp(doc);
    await as(doc, (db) => signRecord(db, key(), examId, signature.stepUp), { ...o, session: signature.binding });
    yield 3;
    if (first && p.doctor) await as(fo, (db) => setMainDoctor(db, key(), patientId, doc.staffId, p.doctor!, null), o);
    if (x.consult) {
      const b = await steps.bill(v, visitId, [{ itemId: w.services.get("SVC-KONSUL")!.itemId, quantity: 1 }]);
      await steps.pay(v, b.invoiceId, b.total);
      yield 4;
      await steps.close(v, visitId);
    } else {
      const { planId, items } = plans.get(p.key)!, left = items.get(x.service!)!, item = left.length > 1 ? left.shift()! : left[0];
      await steps.consent(v, visitId, planId, null);
      const product = x.product ? w.products.get(x.product)! : null;
      const { selectionId } = await steps.select(v, visitId, [{ planItemId: item, quantity: "1" }, ...(product ? [{ catalogVersionId: product.versionId, quantity: "1" }] : [])]);
      yield 3;
      if (x.buys) {
        const sale = await steps.bill(v, null, [{ itemId: w.packages[x.buys].itemId, quantity: 1 }]);
        await steps.pay(v, sale.invoiceId, sale.total);
        await steps.attribute(v, sale.invoiceId);
        packages.set(p.key, (await clinic.owner.query<{ id: string }>(`select id from packages where invoice_id = $1`, [sale.invoiceId])).rows[0].id);
      }
      const inPackage = x.buys ?? x.uses;
      if (inPackage) await as(fo, (db) => reserveSession(db, key(), packages.get(p.key)!, visitId), o);
      const lines = [...(inPackage ? [] : [{ itemId: w.services.get(x.service!)!.itemId, quantity: 1 }]), ...(product ? [{ itemId: product.itemId, quantity: 1, selectionItemId: await steps.selectionRow(v, selectionId, product.versionId) }] : [])];
      if (lines.length) {
        const b = await steps.bill(v, visitId, lines);
        await steps.pay(v, b.invoiceId, b.total);
        await steps.attribute(v, b.invoiceId);
      }
      yield 6;
      const execution = await steps.start(v, visitId, item);
      if (x.spot) spots.set(p.key, (await as(doc, async (db) => addSpot(db, key(), visitId, { versionId: version("SVC-LASER-TONE"), deviceId: await laserOf(branch), area: "Rahang kanan bawah", settings: "1064 nm, spot 7 mm, 1,2 J/cm2, 1 kali lewat", lookOn: w.day(x.day + 3) }), o)).spotId);
      yield 35;
      await steps.finish(v, execution);
      yield 4;
      const by = steps.performer(v);
      if (by.canSign) {
        const s = await w.stepUp(by);
        await as(by, (db) => signNote(db, key(), execution, x.note!, s.stepUp), { ...o, session: s.binding });
      }
      if (x.control) await as(by, (db) => askControl(db, key(), execution, w.day(3)), o);
      for (const id of await steps.dispensing(v, visitId)) {
        await steps.prepare(v, id);
        await steps.hand(v, id);
      }
      yield 4;
      await steps.close(v, visitId);
    }
    if (last && p.routine)
      await as(bc, (db) => saveRoutine(db, key(), patientId, 0, p.routine!.lines.map(([name, am, pm, use, every]) => ({ id: key(), name, medicine: false, morning: !!am, evening: !!pm, use, every })), p.routine!.note), o);
    if (x.score) {
      yield 150;
      await as(CS, (db) => recordSurvey(db, key(), { visitId, score: x.score as SurveyScore }));
    }
  }
  const laserOf = async (branch: string) => (await clinic.owner.query<{ id: string }>(`select id from branch_devices where branch_id = $1 and device_type = 'laser' order by label limit 1`, [branch])).rows[0].id;
  for (const p of people)
    for (const x of p.visits) {
      const when = at(x.day, x.at ?? "13:25"), branch = place(p.branch);
      t.script(when, p.plan ? session(p, x) : steps.full(visit(number(p.key), branch, when, x.service!, { ...(x.product ? { product: x.product } : {}), ...(p.allergy && x === p.visits[0] ? { allergy: { said: p.allergy, corrected: `${p.allergy}, sejak kecil` } } : {}) })));
    }

  // ── Written down twice ── one pair is put together, one pair was put together by mistake and taken apart
  for (const [who, name, phone, day, reason, undo] of [
    ["haryanto", "Haryanto S.", people.find((p) => p.key === "haryanto")!.phone, -19, "Satu orang yang sama, tercatat dua kali saat mendaftar lewat telepon", null],
    ["tegar", "Tegar Wibowo Putra", "+6281100020115", -11, "Nama dan tahun lahir mirip", "Setelah KTP asli dilihat, keduanya orang yang berbeda"],
  ] as const) {
    const p = people.find((x) => x.key === who)!, o = { branchId: place(p.branch) };
    let twice = "", merge = "";
    t.plan(at(day - 2, "10:35"), async () => void (twice = await caller({ name, phone, birth: undo ? "1995-08-04" : p.birth, sex: p.sex, branch: p.branch })));
    t.plan(at(day, "11:10"), async () => {
      const keep = await w.patient(number(who));
      const got = await as(RO, (db) => mergePatients(db, key(), keep, twice, reason), o);
      merge = (got as { mergeId: string }).mergeId;
    });
    if (undo) t.plan(at(day + 2, "14:15"), async () => void (await as(RO, (db) => unmergePatients(db, key(), merge, undo), o)));
  }

  // ── Leads ── from the first message to a paid visit, each step through its own link: the patient, the appointment, the visit, the bill
  const REPLY = [6, 11, 9, 38, 13]; // minutes until central CS answers
  const open = Math.max(morning(0), at(0, "08:05")); // visits of today's leads need the doors open
  const pace = Math.max(0, Math.min(1, (end - open) / (185 * MIN)));
  let campaign: string | undefined;
  for (const [n, l] of leads.entries()) {
    const branch = place(l.branch), today = l.day === 0;
    const created = today ? morning(l.at!) : at(l.day, "09:20") + ((n * 47) % 300) * MIN;
    const after = (minutes: number) => created + minutes * MIN * (today ? Math.min(scale, 1) : 1);
    const stage = (id: string, s: Parameters<typeof setLeadStage>[3]) => as(CS, (db) => setLeadStage(db, key(), id, s));
    t.plan(created, async () => {
      if (["instagram", "ads"].includes(l.source)) campaign ??= (await clinic.owner.query<{ id: string }>(`select id from campaigns where code = 'kulit-sehat'`)).rows[0]?.id;
      const { leadId } = await as(CS, (db) => createLead(db, key(), { source: l.source as LeadSource, branchId: branch, contactName: l.name, contactPhone: l.phone, wantedItemId: w.services.get(l.wants)!.itemId, ...(["instagram", "ads"].includes(l.source) && campaign ? { campaignId: campaign } : {}) }));
      if (l.end === "new") return;
      t.plan(after(REPLY[n % 5]), async () => {
        if (l.result) await as(CS, (db) => recordLeadContact(db, key(), leadId, { result: l.result as ContactResult, ...(l.next === undefined ? {} : { nextOn: w.day(l.next) }), ...(l.note ? { note: l.note } : {}) }));
        else await stage(leadId, { to: "contacted" });
      });
      if (l.end === "contacted") return;
      if (l.end === "lost") return t.plan(at(l.day + 2, "15:20"), async () => void (await stage(leadId, { to: "lost", reason: l.reason as LostReason, ...(l.note ? { note: l.note } : {}) })));
      const i = number(l.name);
      t.plan(after(REPLY[n % 5] + 12), async () => {
        const patientId = await w.patient(i);
        await as(CS, (db) => updateLead(db, leadId, { action: "match", patientId }));
        const booked = async (b: Awaited<ReturnType<typeof reserve>>) => {
          if (b) await stage(leadId, { to: "booked", appointmentId: b.appointmentId });
          return b;
        };
        if (l.books) return void (await booked(await reserveSoon(i, branch, l.wants, l.books, n)));
        const come = today ? Math.max(Date.now(), open) : 0;
        const got = await booked(await reserve(i, branch, l.wants, l.visit!, (free) =>
          today ? free.find((s) => s.startsAt.getTime() >= come && s.startsAt.getTime() < come + 110 * MIN && pace > 0.25)
            : [...free].sort((x, y) => Math.abs(x.startsAt.getTime() - at(l.visit!, "13:30")) - Math.abs(y.startsAt.getTime() - at(l.visit!, "13:30")))[0]));
        // seeded before the doors are open, or on a full day: today's lead comes another day
        if (!got) return void (await booked(await reserveSoon(i, branch, l.wants, [0, 1, 2, 3], n)));
        const arrival = today ? come : got.start - 5 * MIN, speed = today ? pace : 1;
        const v = visit(i, branch, today ? end : arrival, l.wants, { appointment: () => got.appointmentId, quick: today });
        const complete = async () => {
          const o = { branchId: branch };
          await as(clinic.fo[branch], async (db) => completePatient(db, { data: key(), nik: key() }, tenant, patientId, editSnapshot((await getPatient(db, patientId))!),
            { religion: "islam", occupation: "Karyawan swasta", education: "s1", marital_status: n % 2 ? "belum_kawin" : "kawin", address: branch === b1 ? `Jl. Melati Dalam No. ${n + 3}, Jakarta Selatan` : `Jl. Kenanga Raya No. ${n + 3}, Jakarta Pusat` }, `99990000000${l.phone.slice(-5)}`), o);
        };
        if (today && l.end === "arrived") {
          // still in the building: the consultant has written the intake, the doctor is next
          t.plan(arrival, async () => {
            const visitId = await steps.arrive(v);
            await complete();
            await steps.intake(v, visitId);
            await stage(leadId, { to: "arrived", visitId });
          });
          return;
        }
        t.script(arrival, steps.full(v), speed);
        t.plan(arrival + 2 * MIN * speed, complete);
        t.plan(arrival + 12 * MIN * speed, async () => void (await stage(leadId, { to: "arrived" })));
        if (l.end === "converted") t.plan(arrival + 170 * MIN * speed, async () => void (await stage(leadId, { to: "converted" })));
      });
    });
  }

  // ── The schedule ── later today, tomorrow and the days after: people who were here before
  for (const [n, [who, service, days, channel, call]] of ([
    ["Elvira Sasmita", "SVC-FAC-GLOW", [0, 1, 2], "whatsapp", "yes"], ["Hanifa Zahrani", "SVC-FAC-HYDRA", [0, 1, 2], "phone", "missed"], ["Citra Mahardini", "SVC-KONSUL", [0, 1, 2], "whatsapp", null],
    ["Damar Prakasa", "SVC-FAC-ACNE", [0, 1, 2], "whatsapp", "yes"], ["Fadhila Rahmawati", "SVC-FAC-GLOW", [0, 1, 2], "phone", null], ["Bramantyo Adikusuma", "SVC-FAC-HYDRA", [0, 1, 2], "whatsapp", "missed"],
    ["haryanto", "SVC-RF-LIFT", [2, 3, 4], "staff", null], ["Anindya Larasmaya", "SVC-FAC-GLOW", [3, 4, 5], "whatsapp", null], ["Galih Santoso", "SVC-LASER-TONE", [5, 6, 7], "phone", null],
    ["Intan Permatasari", "SVC-FAC-GLOW", [6, 7, 8], "whatsapp", null], ["karmila", "SVC-FAC-ACNE", [8, 9, 10], "whatsapp", null],
  ] as [string, string, number[], BookingChannel, "yes" | "missed" | null][]).entries())
    t.plan(at(-1, "18:55") + n * MIN, async () => {
      const i = number(who), branch = w.patients[i].home, o = { branchId: branch };
      const got = await reserveSoon(i, branch, service, days, n, channel);
      if (got && call) t.plan(morning(30 + n * 4), async () => void (await as(clinic.fo[branch], async (db) => void (call === "yes" ? await confirmAttendance(db, key(), got.appointmentId) : await noteUnanswered(db, key(), got.appointmentId, 0)), o)));
    });
  // Nirmala's third laser session, with her own doctor when he or she is there; today when an hour is left.
  t.plan(at(-1, "18:50"), async () => {
    const i = number("nirmala");
    const got = (await reserveSoon(i, b1, "SVC-LASER-PICO", [0], 1, "whatsapp")) ?? (await reserveSoon(i, b1, "SVC-LASER-PICO", [1, 2, 3, 4], 0, "whatsapp", w.teams[0].doc.staffId));
    if (got) t.plan(morning(82), async () => void (await as(clinic.fo[b1], (db) => confirmAttendance(db, key(), got.appointmentId), { branchId: b1 })));
  });
  // Raka's last session was planned for tomorrow; a meeting in the field moved it.
  t.plan(at(-4, "15:10"), async () => {
    const got = await reserveSoon(number("raka"), b2, "SVC-LASER-TONE", [1, 2], 2, "staff", null);
    if (got) t.plan(morning(64), async () => {
      const o = { branchId: b2 };
      for (const d of [11, 12, 13]) {
        const s = (await as(clinic.fo[b2], (db) => slots(db, { branchId: b2, versionId: version("SVC-LASER-TONE"), date: w.day(d) }), o)).at(-1);
        if (s) return void (await as(clinic.fo[b2], (db) => reschedule(db, key(), got.appointmentId, s.startsAt, s.staffId), o));
      }
    });
  });
  // Mother and daughter, one after the other.
  t.plan(at(-3, "16:35"), async () => {
    const o = { branchId: b2 };
    for (const d of [1, 2, 3]) {
      const a = await reserve(number("endang"), b2, "SVC-FAC-GLOW", d, (free) => free[0]);
      if (!a) continue;
      const b = await reserve(number("keisha"), b2, "SVC-FAC-ACNE", d, (free) => free.find((s) => s.startsAt.getTime() >= a.start + 45 * MIN) ?? free[0]);
      for (const x of [a, b]) if (x) t.plan(morning(71), async () => void (await as(clinic.fo[b2], (db) => confirmAttendance(db, key(), x.appointmentId), o)));
      return;
    }
  });
  for (const [day, who, code, days, parts] of [[-3, "karmila", "SVC-PEEL-BRIGHT", [2, 4], ["sore"]], [-2, "tegar", "SVC-PEEL-BRIGHT", [6], ["siang", "sore"]], [-4, "raka", "SVC-FAC-HYDRA", [5, 6], ["pagi"]], [-1, "Fadhila Rahmawati", "SVC-PEEL-BRIGHT", [3, 6], ["siang"]]] as const)
    t.plan(at(day, "14:50"), async () => {
      const i = number(who), patientId = await w.patient(i);
      await as(CS, (db) => addToWaitlist(db, key(), { branchId: w.patients[i].home, patientId, itemId: w.services.get(code)!.itemId, wishes: { days: [...days], parts: [...parts], staffId: null } }));
    });
  // Two people ask for days off and wait for the manager; one leave is already agreed.
  t.plan(at(-1, "17:20"), async () => void (await as(w.teams[0].bc, (db) => sendLeaveRequest(db, { branchId: b1, kind: "leave", from: w.day(15), to: w.day(15), note: "Mengurus perpanjangan dokumen pribadi" }), { branchId: b1 })));
  t.plan(morning(48), async () => void (await as(w.teams[1].nurse, (db) => sendLeaveRequest(db, { branchId: b2, kind: "leave", from: w.day(16), to: w.day(17), note: "Acara keluarga di luar kota" }), { branchId: b2 })));
  t.plan(at(-6, "15:45"), async () => void (await as(MGR, (db) => addLeave(db, { branchId: b1, staffId: w.teams[0].nurse.staffId, kind: "leave", from: w.day(18), to: w.day(19), reason: "Cuti tahunan" }), { branchId: b1 })));

  // ── Messages ── at both branches; stored through the signed webhook of the mock provider, nothing leaves this computer
  let sent = 0;
  const hear = async (c: Talk, text: string) => {
    const raw = JSON.stringify(inboundText({ wabaId: "100000000000002", phoneNumberId: c.branch === "KMG" ? "610000000001" : "610000000002" }, { id: `wamid.DEMODEPAN${String(++sent).padStart(4, "0")}`, from: `62811000${c.no}`, name: c.name, text, at: Math.floor(Date.now() / 1000) }));
    const a = await receiveMetaWebhook(clinic.pool, raw, signMeta(mockMetaAppSecret()!, raw));
    if (a.status !== 200) throw new Error(`demo seed message refused: ${a.status} ${a.outcomes.join()}`);
  };
  for (const c of talks) {
    const from = c.day ? at(c.day, c.time!) : morning(c.at!), speed = c.day ? 1 : scale;
    const row = async () => (await as(CS, (db) => inboxList(db))).conversations.find((x) => x.contact_wa_id === `62811000${c.no}`)!.id;
    t.script(from, (async function* () {
      for (const [who, gap, text] of c.say) {
        if (gap) yield gap;
        if (who === "in") await hear(c, text);
        else await sendInboxMessage((fn) => as(CS, fn), key(), await row(), { kind: "text", body: text }, { port: mockInboxPort() });
      }
      const id = await row();
      if (c.labels) await as(CS, (db) => updateConversation(db, id, { action: "labels", labels: c.labels! }));
      if (c.assign) await as(CS, (db) => updateConversation(db, id, { action: "assign", staffId: CS.staffId }));
      if (c.note) await as(CS, (db) => addNote(db, key(), id, c.note!));
      if (c.end === "closed") await as(CS, (db) => updateConversation(db, id, { action: "close" }));
    })(), speed);
  }
  t.plan(at(-18, "10:40"), async () => {
    for (const [branch, title, body] of replies) await as(OWN, (db) => saveQuickReply(db, key(), { branchId: branch ? place(branch) : null, title, body, active: true }));
    for (const [name, category, paramCount, body] of templates) await as(MKT, (db) => saveTemplate(db, key(), { name, category, body, paramCount }));
  });

  // ── Complaints ──
  for (const c of complaints) {
    const i = number(c.who), branch = w.patients[i].home, o = { branchId: branch };
    const when = typeof c.at === "number" ? morning(c.at) : at(c.day, c.at ?? "16:10");
    const { nurse, bc, doc } = teamAt(branch, when);
    t.plan(when, async () => {
      const patientId = await w.patient(i);
      const by = c.source === "pharmacist" ? PH : c.kind === "klinis" ? nurse : bc;
      const { taskId } = await as(by, (db) => flagComplaint(db, key(), { patientId, kind: c.kind, source: c.source, summary: c.text, ...(c.triage ? { triage: c.triage } : {}), ...(c.category ? { category: c.category } : {}) }), o);
      if (!c.done && !c.call) return;
      const handler = c.kind === "klinis" ? doc : MGR;
      t.plan(when + 25 * MIN, async () => {
        await as(handler, (db) => takeComplaint(db, key(), taskId), o);
        if (c.kind === "layanan") return;
        const about = (await as(doc, (db) => followedComplaint(db, taskId), o)).options.find((x) => !c.about || x.kind === c.about);
        if (about) await as(doc, (db) => setComplaintSubject(db, key(), taskId, about.kind, about.id), o);
      });
      if (c.call) {
        const [channel, reached, note, next] = c.call;
        t.plan(Math.min(when + 90 * MIN, at(c.day, "20:10")), async () => void (await as(handler, (db) => addComplaintContact(db, key(), taskId, { channel, reached, ...(reached ? { better: "belum" as const } : {}), note, nextOn: w.day(next) }), o)));
      }
      if (c.done) {
        t.plan(at(c.day + 1, "10:20"), async () => void (await as(handler, (db) => noteComplaint(db, key(), taskId, "Pasien sudah dihubungi"), o)));
        t.plan(at(c.day + 1, "15:30"), async () => void (await as(handler, (db) => resolveComplaint(db, key(), taskId, c.done![0], c.done![1]), o)));
      }
    });
  }
  // The peeling that went too fast: two days before today, the skin of the patient reacted (her complaint and the incident are of the same afternoon).
  {
    const when = at(-2, "13:25");
    t.script(when, steps.full(visit(number("Dianita Kusnandar"), b2, when, "SVC-PEEL-ACNE")));
  }

  // ── Safety and quality ──
  for (const x of incidents) {
    const branch = place(x.branch), o = { branchId: branch }, when = x.at === undefined ? at(x.day, x.time!) : morning(x.at);
    t.plan(when, async () => {
      const patientId = x.who ? await w.patient(number(x.who)) : undefined;
      const { incidentId } = await as(teamAt(branch, when).nurse, (db) => reportIncident(db, key(), branch, { classification: x.cls, occurredAt: new Date(Date.now() - 15 * MIN).toISOString(), summary: x.text, immediateResponse: x.act, ...(patientId ? { patientId } : {}) }), o);
      if (x.day === 0) return; // waits for the responsible doctor
      const handle = (day: number, hhmm: string, s: Parameters<typeof handleIncident>[3]) => t.plan(at(day, hhmm), async () => void (await as(FH, (db) => handleIncident(db, key(), incidentId, s), o)));
      handle(x.day + 1, "09:15", { step: "take" });
      if (!x.look) return;
      handle(x.day + 2, "10:30", { step: "investigate", investigation: x.look, rootCause: x.cause! });
      if (!x.fix) return;
      handle(x.day + 3, "09:40", { step: "determine", reportRequired: false });
      handle(x.day + 5, "16:20", { step: "close", correctiveAction: x.fix });
    });
  }
  for (const branch of [b1, b2]) {
    const o = { branchId: branch }, code = branch === b1 ? "KMG" : "MNT", nurse = w.teams[branch === b1 ? 0 : 1].nurse;
    t.plan(at(-w.days + 3, "15:40"), async () => {
      const deviceId = await laserOf(branch);
      await as(MGR, (db) => saveDeviceCard(db, key(), branch, { deviceId, version: 0, serialNo: `CONTOH-PICO-${code}-001`, permitNo: `CONTOH/ALAT/2026/00${branch === b1 ? 1 : 2}`, boughtOn: w.day(-400), warrantyUntil: w.day(branch === b1 ? 280 : 24), technicianName: "Teknisi Kalibrasi Prima Contoh", technicianPhone: "+6281100024001" }), o);
      if (branch === b2) await as(MGR, (db) => setSchedule(db, key(), branch, { deviceId, kind: "maintenance", intervalDays: 30, nextDueOn: w.day(-12) }), o);
    });
    // Today: the fridge is read, the instruments of yesterday go through the autoclave.
    t.plan(Math.max(morning(6), Math.min(end, at(0, "08:10"))), async () => {
      const [fridge] = (await clinic.owner.query<{ id: string }>(`select id from temperature_places where branch_id = $1 order by id limit 1`, [branch])).rows;
      if (fridge && Date.now() > at(0, "07:30")) await as(PH, (db) => recordEntry(db, key(), branch, { kind: "temperature", performedOn: w.day(0), placeId: fridge.id, slot: "morning", low: 38, high: 51, now: 44 }), o);
      await as(nurse, (db) => recordEntry(db, key(), branch, { kind: "sterilization", performedOn: w.day(0), method: "autoclave", items: "Set pinset dan spatula wajah (10 set)", passed: true, cycleNo: `AUT-${code[0]}-20`, roomId: w.rooms[branch].treat[0] }), o);
    });
    // The first week of a month the clinic writes down what it measured in the month before, and the satisfaction of the half year.
    for (let d = -w.days + 10; d <= 0; d++) {
      if (!w.day(d).endsWith("-01")) continue;
      const period = `${w.day(d - 1).slice(0, 7)}-01`;
      t.plan(d < 0 ? at(d, "16:30") : morning(90), async () => {
        for (const [indicator, observed, met] of [["hand_hygiene", 220, branch === b1 ? 196 : 184], ["protective_equipment", 120, branch === b1 ? 120 : 117], ["identification", 160, 160]] as const)
          await as(FH, (db) => recordQuality(db, key(), branch, { indicator, period, observed, met, seen: 0 }), o);
      });
    }
    t.plan(at(-5, "16:50"), async () => {
      const day = w.day(-5), period = `${day.slice(0, 4)}-${day.slice(5, 7) > "06" ? "07" : "01"}-01`;
      const [respondents, met] = branch === b1 ? [64, 1894] : [52, 1490];
      await as(FH, (db) => recordQuality(db, key(), branch, { indicator: "satisfaction", period, observed: respondents * 9, met, respondents, seen: 0 }), o);
    });
  }
  t.plan(at(-12, "10:15"), async () => {
    const deviceId = await laserOf(b2);
    await as(MGR, (db) => recordEntry(db, key(), b2, { kind: "maintenance", performedOn: w.day(-12), deviceId, result: "adjusted", performerName: "Teknisi Kalibrasi Prima Contoh", note: "Lensa dibersihkan dan aliran pendingin disesuaikan" }), { branchId: b2 });
  });
  t.plan(at(-1, "16:20"), async () => {
    const o = { branchId: b2 }, deviceId = await laserOf(b2), nurse = w.teams[0].nurse; // after three the first team is at Menteng
    await as(nurse, (db) => reportDevice(db, key(), b2, { deviceId, usable: true, problem: "Layar sentuh lambat merespons, tindakan tetap bisa dijalankan" }), o);
    for (const [cycleNo, passed, note] of [["AUT-M-18", false, "Indikator belum berubah sempurna, siklus diulang seluruhnya"], ["AUT-M-19", true, "Siklus ulang"]] as const)
      await as(nurse, (db) => recordEntry(db, key(), b2, { kind: "sterilization", performedOn: w.day(-1), method: "autoclave", items: "Set pinset dan spatula wajah (8 set)", passed, cycleNo, roomId: w.rooms[b2].treat[0], note }), o);
  });
}
