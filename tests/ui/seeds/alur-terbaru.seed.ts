// Seed of tests/ui/alur-terbaru.spec.ts (pnpm ui:run; not part of pnpm test; synthetic data only): one live clinic for the flows of 0648 to 0655 as people walk them.
// Tari Titik: with the doctor, an open examination with an empty plan. Dita DP: an online time held for its DP, and a page of her own. Wulan Produk: took two cosmetics home a month ago, and a page
// of her own. Sinta Rencana: a signed plan of three times with days between them, nothing booked. The clinic's WhatsApp: connected with one number, business verification still open.
import { readFileSync, writeFileSync } from "node:fs";
import { it } from "vitest";
import { setKekRingForTests } from "../../../src/lib/keys/runtime";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { setPlanDetails } from "../../../src/modules/clinical/plans/plans";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { makePageLink } from "../../../src/modules/crm/patient-page/links";
import { saveItem } from "../../../src/modules/inventory/stock";
import { mockWabaGraphPort } from "../../../src/modules/messaging/waba/mock";
import { addWaNumber, completeWabaSignup, startWabaSignup } from "../../../src/modules/messaging/waba/waba";
import { setHours, setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { enableMockPort } from "../../../src/modules/payments/payments";
import { changeSetting } from "../../../src/modules/settings/settings";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the walk of the newest flows", { timeout: 300_000 }, async () => {
  setKekRingForTests({ current: 1, keys: new Map([[1, Buffer.from(readFileSync(process.env.KEK_FILE!, "utf8").split("\n")[0].split(":")[1], "base64")]]) });
  const s = await startSeed();
  const q = async (sql: string, args: unknown[] = []) => (await s.h.admin.query(sql, args)).rows;
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Alur Sintetis");
  const b = await s.branch(t, "KMG", "Cabang Kemang");
  const own = await s.person(t, "own.alur@klinik-sintetis.test", "Ibu Pemilik", ["owner"]);
  const staff = (key: string, name: string, role: "facility_head" | "doctor" | "fo_cashier" | "pharmacist") => s.person(t, `${key}.alur@klinik-sintetis.test`, name, [role], [b]);
  const fh = await staff("fh", "dr. Penanggung Jawab", "facility_head");
  const doc = await staff("doc", "dr. Maya", "doctor");
  const fo = await staff("fo", "Lina Front Office", "fo_cashier");
  const ph = await staff("ph", "apt. Sari", "pharmacist");
  for (const [kind, br] of [["str", null], ["sip", b]] as const) {
    const id = (await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
      values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`, [t, doc.staffId, kind, `UI-doc-${kind}`, br, br ? "2099-12-31" : null, own.staffId]))[0].id as string;
    await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
  }
  await s.as(own, (db) => changeSetting(db, { key: "SET-1", branchId: null, value: { nama: "Klinik Alur Sintetis", aksen: "#0A6E86" }, reason: "Nama tampil" }));
  await s.as(own, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "DP booking" }));
  const service = async (code: string, name: string, category: string, price: number, more: object = {}) => {
    const v = await s.as(own, (db) => publish(db, { kind: "service", code }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: price, category, prep_min: 0, treatment_min: 30, buffer_min: 0, indications: "Indikasi", contraindications: "Kontra",
      consent_template: `Templat persetujuan ${name}.`, delegation: "Dokter", aftercare_text: "Hindari matahari.", eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "treatment" }], ...more,
    } as never, "Layanan baru"));
    if (v.approvalId) await s.as(fh, (db) => decideApproval(db, v.approvalId!, true));
    return v;
  };
  const toxin = await service("AL-BTX", "Botox Dahi", "toxin", 1_500_000);
  const laser = await service("AL-LAS", "Laser Toning", "laser_non_ablative", 900_000);
  const facial = await service("AL-FAC", "Facial Glow", "facial", 400_000, { booking_dp_enabled: true, booking_dp_amount: 100_000 });
  await s.as(own, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }))));
  await s.as(own, (db) => upsertRoom(db, b, { name: "Ruang Tindakan 1", kind: "treatment" }));
  await s.as(own, (db) => setServices(db, b, [toxin.itemId, laser.itemId, facial.itemId]));

  const patient = async (name: string, phone: string) => {
    const id = crypto.randomUUID().replace(/-/g, "");
    const p = (await q(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $2, '1992-03-14', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $3, $6, 'fo_cashier') returning id`,
      [t, name, b, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43), fo.staffId]))[0].id as string;
    await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, p, phone]);
    return p;
  };
  const exam = async (p: string) => {
    const v = (await q(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`, [t, b, p, fo.staffId]))[0].id as string;
    return { v, ...(await s.as(doc, (db) => openExam(db, k(), v))) };
  };
  const tari = await exam(await patient("Tari Titik", "+6285800000011"));
  await s.as(doc, (db) => createPlan(db, k(), tari.examId, "Program Dahi Halus", "Garis dahi"));

  const sintaId = await patient("Sinta Rencana", "+6285800000012"), sinta = await exam(sintaId);
  const { planId } = await s.as(doc, (db) => createPlan(db, k(), sinta.examId, "Program Flek", "Melasma ringan"));
  const { itemId } = await s.as(doc, (db) => addPlanItem(db, k(), sinta.examId, planId, { stage: 1, catalog_version_id: laser.versionId, qty: 3 }));
  await s.as(doc, (db) => setPlanDetails(db, k(), sinta.examId, planId, { stage_weeks: { 1: 0 }, session_days: { [itemId]: 28 } }));
  await s.withSecondFactor(doc, () => s.as(doc, (db) => signRecord(db, k(), sinta.examId, stepUpForTests())));

  // an online time of the day after tomorrow, 10:00 in Jakarta, held for its DP
  await s.as(own, (db) => enableMockPort(db));
  const dita = await patient("Dita DP", "+6285800000013");
  await q(`alter table appointments disable trigger appointments_guard`);
  try {
    await q(`select set_config('app.tenant_id', $1, false)`, [t]);
    await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, hold_until, channel, created_by, created_as)
      select $1, $2, $3, $4, $5, d, d + interval '30 minutes', 'held', now() + interval '1 hour', 'online', $6, 'fo_cashier'
      from (select ((now() at time zone 'Asia/Jakarta')::date + 2 + time '10:00') at time zone 'Asia/Jakarta' d) x`, [t, b, dita, facial.versionId, doc.staffId, fo.staffId]);
  } finally {
    await q(`select set_config('app.tenant_id', '', false)`);
    await q(`alter table appointments enable always trigger appointments_guard`);
  }

  const wulan = await patient("Wulan Produk", "+6285800000014");
  for (const [c, name, price, no] of [["AL-KRM", "Krim Pelembap Malam", 145_000, "NA18200100123"], ["AL-SUN", "Tabir Surya SPF 50 PA++++", 210_000, "NA18200100124"]] as const) {
    const item = (await s.as(own, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "non_object", tax_basis: "Barang", normal_price: price } as never, "Produk"))).itemId;
    await s.as(ph, (db) => saveItem(db, k(), null, { catalogItemId: item, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo: no } as never));
    await q("set session_replication_role = replica");
    await q("alter table dispensings disable trigger dispensings_guard"); // the handover itself is tested in tests/pharmacy
    try {
      await q(`insert into dispensings (tenant_id, branch_id, patient_id, invoice_line_id, stock_item_id, quantity, state, prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
        select $1, $2, $3, gen_random_uuid(), si.id, 1, 'handed', now() - interval '30 days', $5, $6, (select id from depots where branch_id = $2 and is_default), now() - interval '30 days', $5, $7, '{}'::jsonb from stock_items si where si.tenant_id = $1 and si.catalog_item_id = $4`,
        [t, b, wulan, item, ph.staffId, `pk-${k()}`, `hk-${k()}`]);
    } finally {
      await q("alter table dispensings enable always trigger dispensings_guard");
      await q("set session_replication_role = origin");
    }
  }
  const page = async (p: string) => { const l = await s.as(fo, (db) => makePageLink(db, k(), p)); if (!l.shown) throw new Error("no link"); return { path: l.path, code: l.code }; };
  const pages = { dita: await page(dita), wulan: await page(wulan) };

  const g = mockWabaGraphPort();
  const { wabaId } = await s.as(own, (db) => startWabaSignup(db, k(), { onboardingChannel: "cloud_api" }));
  await s.as(own, (db) => completeWabaSignup(db, wabaId, "code-unverified", { port: g }));
  await s.as(own, (db) => addWaNumber(db, k(), wabaId, { branchId: b, phoneNumber: "+6281234500011", phoneNumberId: "550000000011" }, { port: g }));

  writeFileSync(`${process.env.UI_OUT!}/seed.json`, JSON.stringify({ password: PASSWORD, people: { own, doc, fo }, tenantId: t, branch: b, visit: tari.v, patients: { sinta: sintaId, dita, wulan }, pages, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
  await s.close();
});
