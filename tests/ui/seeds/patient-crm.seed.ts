// Seed for tests/ui/patient-crm.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic: a clinic with one bookable branch; central CS, a cashier and
// marketing; a patient with a tagihan; three unanswered chats (4 h, 1 h and 5 min old) and an answered one; a score 1 survey of a visit of last week;
// a new lead. Writes $UI_OUT/seed.json. The server shares the KEK (the webhook secret, the message bodies and the lead contacts derive from it).
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import type { Role } from "../../../src/auth/policy";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { issueKasirInvoice, openKasirInvoice } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { createLead } from "../../../src/modules/crm/leads/leads";
import { recordSurvey } from "../../../src/modules/crm/surveys/surveys";
import { saveItem } from "../../../src/modules/inventory/stock";
import { inboundText } from "../../../src/modules/messaging/inbox/fixtures";
import { receiveMetaWebhook, sendInboxMessage, updateConversation } from "../../../src/modules/messaging/inbox/inbox";
import { mockInboxPort, mockMetaAppSecret, signMeta } from "../../../src/modules/messaging/inbox/mock";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { setHours, setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { setWeek } from "../../../src/modules/scheduling/rosters/rosters";
import { PASSWORD, type Person, startSeed } from "./_clinic";

it("seeds the patient and CRM browser check", { timeout: 300_000 }, async () => {
  const kek = Buffer.from(readFileSync(process.env.KEK_FILE!, "utf8").split("\n")[0].split(":")[1], "base64");
  setKekRingForTests({ current: 1, keys: new Map([[1, kek]]) });
  const s = await startSeed();
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik CRM Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  await s.branch(t, "BTR", "Cabang Bintaro"); // central CS works there for the branch notices
  const WIDE: Role[] = ["owner", "central_cs", "marketing"];
  const p: Record<string, Person> = {};
  for (const [key, role, name] of [["own", "owner", "Ibu Pemilik"], ["cs", "central_cs", "Nia CS"], ["fo", "fo_cashier", "Rina Kasir"], ["mk", "marketing", "Dewa Marketing"],
    ["doc", "doctor", "dr. Sinta"], ["fh", "facility_head", "Kepala Fasilitas"], ["ph", "pharmacist", "Apoteker"]] as const) {
    p[key] = await s.person(t, `${key}.pcrm@klinik-sintetis.test`, name, [role], WIDE.includes(role) ? [] : [b1]);
  }
  // the branch takes bookings: hours, a room, one service and a rostered doctor for two weeks
  await s.as(p.own, (db) => setHours(db, b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "09:00", closes: "20:00" }))));
  await s.as(p.own, (db) => upsertRoom(db, b1, { name: "Tindakan 1", kind: "treatment" }));
  const f = await s.as(p.own, (db) => publish(db, { kind: "service", code: "UI-FAC" }, {
    name: "Facial Glow", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 0, treatment_min: 30, buffer_min: 0,
    indications: "Indikasi", contraindications: "Kontraindikasi", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }],
  } as never, "Layanan baru"));
  if (f.approvalId) await s.as(p.fh, (db) => decideApproval(db, f.approvalId!, true));
  await s.as(p.own, (db) => setServices(db, b1, [f.itemId]));
  const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
  for (const n of [0, 7]) {
    const m = new Date(`${day(n)}T12:00:00Z`);
    m.setUTCDate(m.getUTCDate() - ((m.getUTCDay() + 6) % 7));
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => { const x = new Date(m); x.setUTCDate(x.getUTCDate() + i); return x.toISOString().slice(0, 10); });
    const open = days.filter((d) => d > day(0)); // a past shift is refused
    if (open.length) await s.as(p.own, (db) => setWeek(db, b1, days[0], [p.doc.staffId], open.map((d) => ({ staffId: p.doc.staffId, date: d, starts: "09:00", ends: "20:00", kind: "work" as const }))));
  }
  const patient = async (name: string, phone: string) => {
    const id = (await s.h.admin.query(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation,
         education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1990-01-01', 'female', 'nik', 'v1.1.aa.bb.cc', substr(md5(random()::text) || md5(random()::text), 1, 43),
         'islam', 'Karyawan', 's1', 'kawin', $3, $4, 'fo_cashier') returning id`, [t, name, b1, p.fo.staffId])).rows[0].id as string;
    await s.h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, id, phone]);
    return id;
  };
  const dewi = await patient("Dewi Lestari Sintetis", "+6281300000201");
  const rina = await patient("Rina Wulandari Sintetis", "+6281300000202");
  // Dewi's tagihan today
  const serum = (await s.as(p.own, (db) => publish(db, { kind: "product", code: "UI-SRM" }, { name: "Serum Glow", tax_category: "non_object", tax_basis: "Barang", normal_price: 250_000 } as never, "Produk"))).itemId;
  await s.as(p.ph, (db) => saveItem(db, k(), null, { catalogItemId: serum, unit: "pcs", storage: "ruang", highValue: false, active: true }));
  const visit = async (pt: string) => (await s.h.admin.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b1, pt, p.fo.staffId])).rows[0].id as string;
  const { invoiceId } = await s.as(p.fo, async (db) => openKasirInvoice(db, k(), { patientId: dewi, visitId: await visit(dewi) }));
  await s.as(p.fo, (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: serum, quantity: 1 }]));
  const invoice = (await s.h.admin.query(`select number from invoices where id = $1`, [invoiceId])).rows[0].number as string;
  // Rina's closed visit and her score 1
  const v = await visit(rina);
  await s.h.admin.query(`alter table visits disable trigger visits_guard`);
  try {
    await s.h.admin.query(`update visits set closed_at = clock_timestamp(), closed_by = $2 where id = $1`, [v, p.fo.staffId]);
  } finally {
    await s.h.admin.query(`alter table visits enable always trigger visits_guard`);
  }
  const { surveyId } = await s.as(p.cs, (db) => recordSurvey(db, k(), { visitId: v, score: 1 }));
  // WhatsApp
  const g = mockWabaGraphPort();
  const { wabaId } = await s.as(p.own, (db) => startWabaSignup(db, k(), { onboardingChannel: "cloud_api" }));
  await s.as(p.own, (db) => completeWabaSignup(db, wabaId, "code-verified", { port: g }));
  await s.as(p.own, (db) => addWaNumber(db, k(), wabaId, { branchId: b1, phoneNumber: "+6281211110001", phoneNumberId: "6100000001" }, { port: g }));
  const now = Math.floor(Date.now() / 1000);
  const inbound = async (id: string, from: string, name: string, text: string, ago: number) => {
    const raw = JSON.stringify(inboundText({ wabaId: "100000000000002", phoneNumberId: "6100000001" }, { id, from, name, text, at: now - ago * 60 }));
    await receiveMetaWebhook(s.app, raw, signMeta(mockMetaAppSecret()!, raw));
    const m = (await s.h.admin.query(`select id, conversation_id from messages where provider_message_id = $1`, [id])).rows[0];
    return { message: m.id as string, conversation: m.conversation_id as string };
  };
  const late = await inbound("wamid.PCRMUI0001", "6281300000301", "Tina Lima Menit", "Halo, mau tanya harga.", 5);
  const complaint = await inbound("wamid.PCRMUI0002", "6281300000201", "Dewi Empat Jam", "Kulit saya perih rahasia sejak kemarin.", 240);
  const mid = await inbound("wamid.PCRMUI0003", "6281300000303", "Umi Satu Jam", "Apakah buka hari Minggu?", 60);
  const answered = await inbound("wamid.PCRMUI0004", "6281300000304", "Vina Sudah Dibalas", "Terima kasih.", 300);
  await sendInboxMessage((fn) => s.as(p.fo, fn), k(), answered.conversation, { kind: "text", body: "Sama-sama, Kak." }, { port: mockInboxPort() });
  await s.as(p.fo, (db) => updateConversation(db, complaint.conversation, { action: "match", patientId: dewi, reason: "nomor_baru" }));
  // a new lead by phone, not matched
  const { leadId } = await s.as(p.cs, (db) => createLead(db, k(), { source: "phone", branchId: b1, contactName: "Wati Lead Sintetis", contactPhone: "+6281300000202" }));
  writeFileSync(`${process.env.UI_OUT}/seed.json`, JSON.stringify({
    password: PASSWORD, people: Object.fromEntries(Object.entries(p).map(([key, x]) => [key, { email: x.email }])), dewi, rina, invoice, survey: surveyId, lead: leadId, next: day(1),
    chats: { late, complaint, mid, answered }, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName,
  }));
  setKekRingForTests(undefined);
  await s.close();
});
