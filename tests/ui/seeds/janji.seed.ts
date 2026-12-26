// Seed for tests/ui/janji.spec.ts (pnpm ui:run; not part of pnpm test). Synthetic data only. A live clinic with two branches open all day,
// SET-10 on (limit 24 hours), one doctor whose practice permit ends tomorrow and one whose permit is valid, a service with a DP and one
// without, and appointments: `early` with a DP and 3 days ahead (before the limit), `late` with a DP and about 5 hours ahead (past it),
// `plain` without a DP, three of dr. Bima on days 5 to 7 (his leave), `laser` on a device the logbook says is out of service,
// `priced` of a service whose price changed after it was booked, `gone` of a doctor who has left since, and `other` at the second branch. Writes $UI_OUT/seed.json.
import { forfeitTerms } from "../../cashier/dp-forfeit";
import { writeFileSync } from "node:fs";
import { it } from "vitest";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { receiveDeposit } from "../../../src/modules/cashier/deposits/deposits";
import { publish } from "../../../src/modules/catalog/catalog";
import { setHours, setServices, upsertDevice, upsertRoom } from "../../../src/modules/org/branches/branches";
import { recordEntry } from "../../../src/modules/safety/safety";
import { setWeek } from "../../../src/modules/scheduling/rosters/rosters";
import { changeSetting } from "../../../src/modules/settings/settings";
import { PASSWORD, startSeed } from "./_clinic";

it("seeds the appointment pages' browser check", { timeout: 300_000 }, async () => {
  const out = process.env.UI_OUT!;
  const s = await startSeed();
  const t = await s.clinic("PT Klinik Janji Sintetis");
  const b1 = await s.branch(t, "KMG", "Cabang Kemang");
  const b2 = await s.branch(t, "BDG", "Cabang Bandung");
  const mail = (k: string) => `${k}.janji@klinik-sintetis.test`;
  const owner = await s.person(t, mail("owner"), "Owner Sintetis", ["owner"]);
  const fh = await s.person(t, mail("fh"), "dr. Penanggung Jawab", ["facility_head"], [b1]);
  const manager = await s.person(t, mail("manager"), "Manajer Kemang", ["manager"], [b1]);
  const fo = await s.person(t, mail("fo"), "FO Kemang", ["fo_cashier"], [b1]);
  const cs = await s.person(t, mail("cs"), "CS Pusat", ["central_cs"]);
  const ayu = await s.person(t, mail("ayu"), "dr. Ayu Lestari", ["doctor"], [b1]);
  const bima = await s.person(t, mail("bima"), "dr. Bima Pratama", ["doctor"], [b1]);
  const dina = await s.person(t, mail("dina"), "dr. Dina Pindah", ["doctor"], [b1]);
  const citra = await s.person(t, mail("citra"), "dr. Citra Bandung", ["doctor"], [b2]);
  const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + n * 86_400_000));
  const add = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  for (const b of [b1, b2]) {
    await s.as(owner, (db) => setHours(db, b, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" }))));
    await s.as(owner, (db) => upsertRoom(db, b, { name: "Ruang Konsul 1", kind: "consultation" }));
  }
  await s.as(owner, (db) => upsertRoom(db, b1, { name: "Ruang Konsul 2", kind: "consultation" }));
  await s.as(owner, (db) => upsertDevice(db, b1, { type: "laser", label: "Laser CO2 A" }));
  const service = async (code: string, name: string, extra: object) => {
    const v = await s.as(owner, (db) => publish(db, { kind: "service", code }, {
      name, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Konsultasi", contraindications: "-", consent_template: "-", delegation: "Dokter", aftercare_text: "-",
      eligibility: [{ role: "doctor", mode: "performs" }], resources: [{ kind: "room", code: "consultation" }], ...extra,
    } as never, "Layanan baru"));
    if (v.approvalId) await s.as(fh, (db) => decideApproval(db, v.approvalId!, true));
    return { versionId: v.versionId, itemId: v.itemId };
  };
  const plainSvc = await service("KONSUL", "Konsultasi Dokter", {});
  const dpSvc = await service("KONSUL-DP", "Konsultasi Prioritas", { booking_dp_enabled: true, booking_dp_amount: 200_000 });
  const pricedSvc = await service("KONSUL-KULIT", "Konsultasi Kulit", {});
  for (const b of [b1, b2]) await s.as(owner, (db) => setServices(db, b, [plainSvc.itemId, dpSvc.itemId, pricedSvc.itemId]));
  await s.as(owner, (db) => changeSetting(db, { key: "SET-10", branchId: null, value: { dp_booking: true, batas_ubah: 24 }, reason: "Uji DP" }));
  await s.as(owner, forfeitTerms);
  const mon = add(day(0), -((new Date(`${day(0)}T12:00:00Z`).getUTCDay() + 6) % 7));
  for (const wk of [mon, add(mon, 7)]) {
    const days = [0, 1, 2, 3, 4, 5, 6].map((i) => add(wk, i)).filter((d) => d >= day(0));
    await s.as(owner, (db) => setWeek(db, b1, wk, [ayu.staffId, bima.staffId], days.flatMap((d) => [ayu, bima].map((p) => ({ staffId: p.staffId, date: d, starts: "00:00", ends: "24:00", kind: "work" as const })))));
  }
  // Permits: dr. Ayu's ends tomorrow, dr. Bima's is valid.
  for (const [p, until] of [[ayu, day(1)], [bima, "2099-12-31"]] as const) {
    for (const [kind, exp] of [["str", null], ["sip", until]] as const) {
      const id = (await s.h.admin.query(
        `insert into staff_credentials (tenant_id, staff_id, kind, number, issuer, profession, branch_id, valid_from, expires_on, recorded_by)
         values ($1, $2, $3, $4, 'Konsil Kesehatan', 'dokter', $5, '2024-01-01', $6, $7) returning id`,
        [t, p.staffId, kind, `${kind.toUpperCase()}-${p.staffId.slice(-6)}`, kind === "sip" ? b1 : null, exp, owner.staffId])).rows[0].id as string;
      await s.h.admin.query(`update staff_credentials set state = 'verified', decided_by = $2, decided_at = now() where id = $1`, [id, fh.staffId]);
    }
  }
  let k = 0;
  const patient = async (name: string, branch = b1) => {
    const id = (await s.h.admin.query(
      `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, no_identity_reason, religion, occupation, education, marital_status, registered_branch_id, created_by, created_as)
       values ($1, $2, $3, '1990-01-01', 'female', 'newborn_via_guardian', 'Data sintetis', 'islam', 'Karyawan', 's1', 'kawin', $4, $5, 'fo_cashier') returning id`,
      [t, `RM-${String(++k).padStart(6, "0")}`, name, branch, fo.staffId])).rows[0].id as string;
    await s.h.admin.query(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [t, id, `+62811000020${String(k).padStart(2, "0")}`]);
    return id;
  };
  const room = async (b: string, i = 0) => (await s.h.admin.query(`select id from rooms where branch_id = $1 order by name`, [b])).rows[i].id as string;
  const device = (await s.h.admin.query(`select id from branch_devices where branch_id = $1`, [b1])).rows[0].id as string;
  const mk = async (pt: string, start: Date, doc: { staffId: string }, versionId: string, o: { branch?: string; device?: string; room?: number } = {}) => {
    const branch = o.branch ?? b1;
    const end = new Date(start.getTime() + 30 * 60_000);
    const id = (await s.h.admin.query(
      `insert into appointments (tenant_id, branch_id, patient_id, catalog_version_id, performer_staff_id, starts_at, ends_at, state, channel, created_by, created_as, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'booked', 'phone', $8, 'fo_cashier', now() - interval '4 days') returning id`, [t, branch, pt, versionId, doc.staffId, start, end, fo.staffId])).rows[0].id as string;
    for (const [kind, rid] of [["staff", doc.staffId], ["room", await room(branch, o.room ?? 0)], ...(o.device ? [["device", o.device]] : [])])
      await s.h.admin.query(`insert into resource_reservations (tenant_id, branch_id, appointment_id, kind, resource_id, starts_at, ends_at) values ($1, $2, $3, $4, $5, $6, $7)`, [t, branch, id, kind, rid, start, end]);
    return id;
  };
  const at = (d: string, hm: string) => new Date(`${d}T${hm}:00+07:00`);
  const soon = new Date(Math.ceil((Date.now() + 5 * 3_600_000) / 900_000) * 900_000);
  const early = await mk(await patient("Rina Awal"), at(day(3), "10:00"), bima, dpSvc.versionId);
  const late = await mk(await patient("Lala Mepet"), soon, bima, dpSvc.versionId, { room: 1 });
  const plain = await mk(await patient("Putri Biasa"), at(day(3), "13:00"), bima, plainSvc.versionId);
  const leave = [await mk(await patient("Cuti Satu"), at(day(5), "09:00"), bima, plainSvc.versionId), await mk(await patient("Cuti Dua"), at(day(6), "09:00"), bima, plainSvc.versionId),
    await mk(await patient("Cuti Tiga"), at(day(7), "09:00"), bima, plainSvc.versionId)];
  const laser = await mk(await patient("Lina Laser"), at(day(4), "15:00"), ayu, plainSvc.versionId, { device, room: 1 });
  const priced = await mk(await patient("Hana Harga"), at(day(4), "10:00"), bima, pricedSvc.versionId);
  // The old price was in force on the booking day (the bookings are made 4 days back): without this there is no price to keep (0279).
  await s.h.admin.query(`alter table catalog_versions disable trigger catalog_versions_guard`);
  await s.h.admin.query(`update catalog_versions set created_at = now() - interval '10 days', decided_at = now() - interval '10 days' where id = $1`, [pricedSvc.versionId]);
  await s.h.admin.query(`alter table catalog_versions enable always trigger catalog_versions_guard`);
  const newer = await s.as(owner, (db) => publish(db, { itemId: pricedSvc.itemId }, { name: "Konsultasi Kulit", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 550_000 } as never, "Harga baru"));
  if (newer.approvalId) await s.as(fh, (db) => decideApproval(db, newer.approvalId!, true));
  await mk(await patient("Gita Tertinggal"), at(day(4), "11:00"), dina, plainSvc.versionId);
  await s.h.admin.query(`update memberships set effective_to = now() where id = (select membership_id from staff where id = $1)`, [dina.staffId]);
  const other = await mk(await patient("Rahasia Bandung", b2), at(day(3), "10:00"), citra, plainSvc.versionId, { branch: b2 });
  const fresh = await patient("Budi Baru");
  for (const id of [early, late]) await s.as(fo, (db) => receiveDeposit(db, crypto.randomUUID(), id, { method: "transfer", details: { bank: "BCA", reference: `REF-${id.slice(-6)}` } }));
  await s.as(manager, (db) => recordEntry(db, crypto.randomUUID(), b1, { kind: "maintenance", performedOn: day(0), deviceId: device, result: "out_of_service", performerName: "Teknisi Sintetis" }));
  await s.close();
  writeFileSync(`${out}/seed.json`, JSON.stringify({
    password: PASSWORD, people: { owner, manager, fo, cs, ayu, bima, dina }, b1, b2, early, late, plain, leave, laser, priced, other, fresh, days: [0, 1, 2, 3, 4, 5, 6, 7].map(day), db: s.h.dbName,
    authUrl: s.authUrl, appUrl: s.appUrl,
  }));
});
