// Seed of tests/ui/tim-klinik.spec.ts (wave 40; pnpm ui:run, not part of pnpm test). Synthetic data only.
// Cabang Kemang: dr. Maya and dr. Bima, two nurses, two people at the desk, two consultation rooms, two treatment rooms.
//   Antrean Dokter: Ayu has no doctor, Bunga is dr. Maya's, Citra (a long name) and Dina are dr. Bima's; all with a number.
//   Ruang Tindakan: Ratna and Sekar can start; Tiara was booked with dr. Maya and given to dr. Bima; Vina walked in and was given to dr. Bima; Umi is treated by Ners Eka in Ruang Tindakan 2 since now.
// Cabang Bintaro: one doctor with one patient, so Antrean Dokter has no tabs there.
import { writeFileSync } from "node:fs";
import { it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { publish } from "../../../src/modules/catalog/catalog";
import { captureConsent, consentText } from "../../../src/modules/clinical/consent/consent";
import { addPlanItem, createPlan, openExam } from "../../../src/modules/clinical/exam/exam";
import { signRecord } from "../../../src/modules/clinical/records/records";
import { startTreatment } from "../../../src/modules/treatment/treatment";
import { setVisitDoctor } from "../../../src/modules/visits/doctor";
import { walkIn } from "../../../src/modules/visits/queue/queue";
import { billAndPay } from "../../support/bill";
import { png } from "../../support/png";
import { stepUpForTests } from "../../support/step-up";
import { PASSWORD, type Person, startSeed } from "./_clinic";

it("seeds the browser check of the clinic team", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const s = await startSeed();
  const q = async (sql: string, a: unknown[] = []) => (await s.h.admin.query(sql, a)).rows;
  const k = () => crypto.randomUUID();
  const t = await s.clinic("PT Klinik Tim Sintetis");
  const [b1, b2] = [await s.branch(t, "KMG", "Cabang Kemang"), await s.branch(t, "BTR", "Cabang Bintaro")];
  const mail = (x: string) => `${x}.tim@klinik-sintetis.test`;
  const own = await s.person(t, mail("own"), "Ibu Pemilik", ["owner"]);
  const fh = await s.person(t, mail("fh"), "dr. Hana Wibisono", ["facility_head"], [b1]);
  const maya = await s.person(t, mail("maya"), "dr. Maya Anggraini", ["doctor"], [b1]);
  const bima = await s.person(t, mail("bima"), "dr. Bima Prakoso", ["doctor"], [b1]);
  const sinta = await s.person(t, mail("sinta"), "dr. Sinta Lestari", ["doctor"], [b2]);
  const dita = await s.person(t, mail("dita"), "Ners Dita", ["nurse"], [b1]);
  const eka = await s.person(t, mail("eka"), "Ners Eka", ["nurse"], [b1]);
  const lina = await s.person(t, mail("lina"), "Lina Front Office", ["fo_cashier"], [b1]);
  const tari = await s.person(t, mail("tari"), "Tari Front Office", ["fo_cashier"], [b1]);
  const nani = await s.person(t, mail("nani"), "Nani Front Office", ["fo_cashier"], [b2]);
  for (const [p, profession, branch] of [[maya, "dokter", b1], [bima, "dokter", b1], [sinta, "dokter", b2], [dita, "perawat", b1], [eka, "perawat", b1]] as const) {
    for (const [kind, br] of [["str", null], [profession === "dokter" ? "sip" : "sipp", branch]] as const) {
      const [{ id }] = await q(`insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
        values ($1, $2, $3, $4, 'Konsil Kesehatan', $5, $6, '2024-01-01', $7, $8) returning id`, [t, p.staffId, kind, `TIM-${p.staffId.slice(0, 8)}-${kind}`, profession, br, br ? "2099-12-31" : null, own.staffId]);
      await q(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
    }
  }
  for (const [name, kind] of [["Ruang Periksa 1", "consultation"], ["Ruang Periksa 2", "consultation"], ["Ruang Tindakan 1", "treatment"], ["Ruang Tindakan 2", "treatment"]]) {
    await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, $3, $4)`, [t, b1, name, kind]);
  }
  const room2 = (await q(`select id from rooms where branch_id = $1 and name = 'Ruang Tindakan 2'`, [b1]))[0].id as string;
  await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang Periksa', 'consultation')`, [t, b2]);
  const f = await s.as(own, (db) => publish(db, { kind: "service", code: "TIM-FAC" }, {
    name: "Facial Hidrasi", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "facial", prep_min: 10, treatment_min: 30, buffer_min: 10,
    indications: "Indikasi", consent_template: "Templat persetujuan Facial Hidrasi.", delegation: "Dokter", aftercare_text: "Perawatan",
    eligibility: [{ role: "doctor", mode: "performs" }, { role: "nurse", mode: "performs" }],
  } as never, "Layanan baru"));
  if (f.approvalId) await s.as(fh, (db) => db.query(`select approval_decide($1, true, null)`, [f.approvalId]));

  let n = 0;
  const patient = async (name: string, branch: string, by: Person) => {
    const id = k().replace(/-/g, "");
    return (await q(`insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
      values ($1, $2, $3, '1991-02-03', 'female', 'nik', $6, $7, 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
      [t, `RM-${String(++n).padStart(6, "0")}`, name, branch, by.staffId, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)]))[0].id as string;
  };
  const arrive = async (name: string, branch = b1, by = lina) => {
    const pid = await patient(name, branch, by);
    const w = await s.as(by, (db) => walkIn(db, k(), pid, null));
    return { name, visit: w.visitId as string, number: w.number as string };
  };
  const give = (visit: string, to: Person, seen: Person | null = null) => s.as(lina, (db) => setVisitDoctor(db, k(), visit, to.staffId, seen?.staffId ?? null));
  // The visit gets an appointment with this doctor, as if she had booked (tests/visits/doctor-and-room.test.ts booked()).
  const booked = async (visit: string, by: Person) => {
    const was = await q(`select tgrelid::regclass::text as t, tgname as n, tgenabled as e from pg_trigger where not tgisinternal and tgrelid::regclass::text = any($1)`, [["appointments", "visits"]]);
    for (const x of ["appointments", "visits"]) await q(`alter table ${x} disable trigger user`);
    try {
      const [{ id }] = await q(`insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, state_changed_at, state_changed_by, channel, created_by, created_as)
        select tenant_id, branch_id, patient_id, $2, $3, now() - interval '5 minutes', now() + interval '25 minutes', 'arrived', now(), $4, 'phone', $4, 'fo_cashier' from visits where id = $1 returning id`, [visit, f.versionId, by.staffId, lina.staffId]);
      await q(`update visits set appointment_id = $2, kind = 'booked' where id = $1`, [visit, id]);
    } finally { for (const g of was) if (g.e !== "D") await q(`alter table ${g.t} enable ${g.e === "A" ? "always " : ""}trigger ${g.n}`); }
  };
  // Examined, signed, agreed and paid: she can start.
  const ready = async (visit: string, doctor: Person) => {
    const { examId } = await s.as(doctor, (db) => openExam(db, k(), visit));
    const { planId } = await s.as(doctor, (db) => createPlan(db, k(), examId, "Program Kulit", "Kondisi uji"));
    const { itemId } = await s.as(doctor, (db) => addPlanItem(db, k(), examId, planId, { stage: 1, catalog_version_id: f.versionId, qty: 1 }));
    await s.withSecondFactor(doctor, () => s.as(doctor, (db) => signRecord(db, k(), examId, stepUpForTests())));
    const tx = await s.as(doctor, (db) => consentText(db, visit, planId));
    await s.as(doctor, (db) => captureConsent(db, k(), { visitId: visit, planId, signer: "patient", expectedHash: tx.content_hash, signature: png() }));
    await billAndPay(s.h.admin, (fn) => s.as(lina, fn), visit, [itemId]);
    return itemId;
  };

  const ayu = await arrive("Ayu Lestari");
  const bunga = await arrive("Bunga Citra Larasati");
  await give(bunga.visit, maya);
  const citra = await arrive("Raden Ajeng Citra Kusumaningrum Hadiwijaya Putri");
  await give(citra.visit, bima);
  const dina = await arrive("Dina Rahmawati");
  await give(dina.visit, bima);
  const ratna = await arrive("Ratna Wulandari");
  await ready(ratna.visit, maya);
  const sekar = await arrive("Sekar Arum");
  await ready(sekar.visit, maya);
  const tiara = await arrive("Tiara Puspita");
  await booked(tiara.visit, maya);
  await give(tiara.visit, bima, maya);
  await ready(tiara.visit, bima);
  const vina = await arrive("Vina Melati");
  await give(vina.visit, bima);
  await ready(vina.visit, bima);
  const umi = await arrive("Umi Kalsum");
  const item = await ready(umi.visit, maya);
  await s.as(eka, (db) => startTreatment(db, k(), umi.visit, { planItemId: item, performerId: eka.staffId, identityConfirmed: true, roomId: room2 }));
  const wati = await arrive("Wati Bintaro", b2, nani);

  await s.close();
  const people = Object.fromEntries(Object.entries({ own, fh, maya, bima, sinta, dita, eka, lina, tari }).map(([key, p]) => [key, { email: p.email }]));
  writeFileSync(`${out}/seed.json`, JSON.stringify({ password: PASSWORD, people, patients: { ayu, bunga, citra, dina, ratna, sekar, tiara, umi, vina, wati }, authUrl: s.authUrl, appUrl: s.appUrl, db: s.h.dbName }));
});
