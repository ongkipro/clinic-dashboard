// Paket & Saldo (UX-13, PR-20, T-076): every route (the patient search, a patient's packages and balance, Isi Paket)
// and the actions. Each run seeds in B a package template, a patient with a package (partly paid) and a balance, and an
// open visit; then runs as the caller's own FO/cashier and owner: B's patient is absent from the search and not found
// by id; B's package template is not listed; every write on B's rows is refused. As B's staff (positive control)
// everything succeeds. HYG-AUDIT-22 Tukar Sesi: each run also seeds an approved dearer swap on B's second session (B's FO
// asks, B's doctor approves); A can neither ask a swap on B's session nor bill (Tagih Selisih) B's difference, and the
// Paket & Saldo swap states of B's patient are not found for A. Synthetic data (MIG-2).
import { CommandError } from "../../../src/lib/command";
import { issueKasirInvoice, openKasirInvoice, receivePayment } from "../../../src/modules/cashier/kasir/kasir";
import { publish } from "../../../src/modules/catalog/catalog";
import { assignBranch, assignRole, createMembership } from "../../../src/modules/org/identity";
import {
  cancelPackage, decideSubstitution, packageContents, patientPackages, releaseSession, requestSubstitution, reserveSession, searchPatients, sessionSubstitutions,
  setPackageContents, topUpBalance,
} from "../../../src/modules/packages/packages";
import { addBeneficiary, packageSharing, removeBeneficiary, setPackageSharing } from "../../../src/modules/packages/sharing/sharing";
import { myShift } from "../../../src/modules/cashier/shifts/shifts";
import { addMachine, chooseMachines, openDays, paymentMachines, saveSlips, setMachine, shiftMachines } from "../../../src/modules/cashier/machines/machines";
import { addPlatform, createOffer, endOffer, switchPlatform, voucherPlatforms } from "../../../src/modules/promo/platforms";
import { createLevel, endLevel, joinMember, memberLevels, patientMember } from "../../../src/modules/promo/members";
import { cancelInstalmentSchedule, instalmentSchedules, setInstalmentSchedule } from "../../../src/modules/packages/schedules/schedules";
import { promoItems } from "../../../src/modules/promo/offers";
import { defineCases, type IsolationEnv } from "../case";
import { asStaff } from "../as-staff";

process.env.DEPLOY_ENV = "local";

type CaseRole = "fo_cashier" | "owner" | "facility_head" | "doctor";
const accOf = new Map<string, string>();
async function member(env: IsolationEnv, tenantId: string, branchId: string, role: CaseRole): Promise<string> {
  const k = `${tenantId}:${role}`;
  const known = accOf.get(k);
  if (known) return known;
  const acc = (await env.owner.query(`insert into auth_user (name, email) values ('Staf', $1) returning id`, [`${role}.pkt76.${tenantId}@klinik-sintetis.test`])).rows[0].id as string;
  const { staffId } = await createMembership(env.owner, { tenantId, accountId: acc, displayName: `Staf Paket ${role}` });
  const c = await env.owner.connect();
  try {
    const rid = await assignRole(c, { tenantId, staffId, role });
    if (role !== "owner") await assignBranch(c, { tenantId, staffRoleId: rid, branchId });
  } finally {
    c.release();
  }
  accOf.set(k, acc);
  return acc;
}
const as = asStaff(member);
const asMine = <T>(env: IsolationEnv, role: CaseRole, fn: (db: never) => Promise<T>) => as(env, env.actor.tenantId, env.actor.branchId, role, fn);

let runs = 0;
type Seed = { name: string; mrn: string; patient: string; pkg: string; version: string; versionName: string; visit: string; session: string; service: string; draft: string;
  item: string; beneficiary: string; child2: string; schedule: string; service2: string; substitution: string; level: string; levelName: string; platform: string; platformName: string; offer: string; machine: string; machineName: string; receipt: string; shift: string };
const latest = new Map<string, Seed>();
const templates = new Map<string, { item: string; version: string; versionName: string; service: string; service2: string }>();
async function victim(env: IsolationEnv): Promise<Seed> {
  const t = env.victim.tenantId;
  const b = env.victim.branchId;
  const k = () => crypto.randomUUID();
  const n = ++runs;
  let tpl = templates.get(t);
  if (!tpl) {
    const svc = await as(env, t, b, "owner", (db) => publish(db, { kind: "service", code: `PKS-${t.slice(0, 6).toUpperCase()}` }, {
      name: "Layanan Rahasia Paket", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "facial", prep_min: 10, treatment_min: 30,
      buffer_min: 10, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Baru"));
    if (svc.approvalId) await as(env, t, b, "facility_head", (db) => (db as unknown as { query: (s: string, a: unknown[]) => Promise<unknown> }).query(`select approval_decide($1, true, null)`, [svc.approvalId]));
    const versionName = `Paket Rahasia ${t.slice(0, 8)}`;
    const pk = await as(env, t, b, "owner", (db) => publish(db, { kind: "package", code: `PKG-${t.slice(0, 6).toUpperCase()}` },
      { name: versionName, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 200_000 } as never, "Baru"));
    await as(env, t, b, "owner", (db) => setPackageContents(db, k(), pk.versionId, [{ serviceItemId: svc.itemId, count: 2 }]));
    // HYG-AUDIT-22: a dearer service for Tukar Sesi (the difference is billed in Kasir).
    const svc2 = await as(env, t, b, "owner", (db) => publish(db, { kind: "service", code: `PKT-${t.slice(0, 6).toUpperCase()}` }, {
      name: "Layanan Rahasia Tukar", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 300_000, category: "facial", prep_min: 10, treatment_min: 30,
      buffer_min: 10, indications: "Indikasi", consent_template: "Templat.", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
    } as never, "Baru"));
    if (svc2.approvalId) await as(env, t, b, "facility_head", (db) => (db as unknown as { query: (s: string, a: unknown[]) => Promise<unknown> }).query(`select approval_decide($1, true, null)`, [svc2.approvalId]));
    tpl = { item: pk.itemId, version: pk.versionId, versionName, service: svc.itemId, service2: svc2.itemId };
    // T-082: B's template shares (the owner's switch), so B's package can carry a beneficiary.
    await as(env, t, b, "owner", (db) => setPackageSharing(db as never, k(), pk.itemId, true, "Paket keluarga"));
    templates.set(t, tpl);
  }
  const name = `Pasien Rahasia Paket ${t.slice(0, 8)} ${n}`;
  const id = crypto.randomUUID().replace(/-/g, "");
  const row = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, $3, '1990-01-01', 'female', 'nik', $4, $5, 'islam', 'Karyawan', 's1', 'kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id, mrn`,
    [t, b, name, `v1.1.${id}.${id}.${id}`, (id + id).slice(0, 43)])).rows[0];
  const patient = row.id as string;
  const { invoiceId } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { patientId: patient }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), invoiceId, [{ itemId: tpl!.item, quantity: 1 }]));
  await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), invoiceId, [{ method: "cash", amount: 100_000, cashTendered: 100_000 }]));
  const { receipt_id: receipt } = await as(env, t, b, "fo_cashier", (db) => topUpBalance(db, k(), patient, null, { method: "edc", amount: 50_000 }));
  const shift = (await as(env, t, b, "fo_cashier", (db) => myShift(db as never, null)))!.id;
  const pkg = (await env.owner.query(`select id from packages where invoice_id = $1`, [invoiceId])).rows[0].id as string;
  const fo = (await env.owner.query(`select s.id from staff s join staff_roles r on r.staff_id = s.id where s.tenant_id = $1 and r.role = 'fo_cashier' limit 1`, [t])).rows[0].id;
  const visit = (await env.owner.query(`insert into visits (tenant_id, branch_id, patient_id, kind, checked_in_by) values ($1, $2, $3, 'walk_in', $4) returning id`,
    [t, b, patient, fo])).rows[0].id as string;
  const { sessionId: session } = await as(env, t, b, "fo_cashier", (db) => reserveSession(db, k(), pkg, visit));
  const kid = crypto.randomUUID().replace(/-/g, "");
  const child = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Anak Rahasia', '2010-01-01', 'female', 'nik', $3, $4, 'islam', 'Pelajar', 'sma', 'belum_kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, b, `v1.1.${kid}.${kid}.${kid}`, (kid + kid).slice(0, 43)])).rows[0].id as string;
  const { beneficiaryId: beneficiary } = await as(env, t, b, "fo_cashier", (db) => addBeneficiary(db, k(), pkg, child, "Anak pemilik"));
  const child2 = (await env.owner.query(
    `insert into patients (tenant_id, mrn, full_name, birth_date, sex, identity_type, identity_enc, identity_bidx, religion, occupation, education,
                           marital_status, registered_branch_id, created_by, created_as)
     values ($1, 'RM-' || (1000000000000 + floor(random() * 8999999999999))::bigint::text, 'Anak Rahasia Dua', '2012-01-01', 'female', 'nik', $3, $4, 'islam', 'Pelajar', 'smp', 'belum_kawin', $2,
             (select s.id from staff s where s.tenant_id = $1 limit 1), 'fo_cashier') returning id`,
    [t, b, `v1.1.k${kid}.${kid}.${kid}`, ('k' + kid + kid).slice(0, 43)])).rows[0].id as string;
  // An unsold package version of B (Isi Paket edits only unsold versions).
  const draft = (await as(env, t, b, "owner", (db) => publish(db, { kind: "package", code: `PKD-${t.slice(0, 4).toUpperCase()}${n}` },
    { name: `Paket Draf ${n}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000 } as never, "Baru"))).versionId;
  for (const x of [name, row.mrn, patient, pkg, visit, session, tpl.versionName, draft]) env.victimSecret(x);
  env.victimSecret(beneficiary);
  // T-083: an agreed instalment schedule on B's package (B paid 100,000 of 200,000).
  const due = new Date(Date.now() + 10 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const { scheduleId: schedule } = await as(env, t, b, "fo_cashier", (db) => setInstalmentSchedule(db, k(), { packageId: pkg }, [{ dueOn: due, amount: 50_000 }]));
  env.victimSecret(schedule);
  // HYG-AUDIT-22: an approved dearer swap, ready for Tagih Selisih, on a second package of B's patient paid in full (a swap needs an
  // unlocked session; the first package is half paid for the instalment attempts).
  const { invoiceId: inv2 } = await as(env, t, b, "fo_cashier", (db) => openKasirInvoice(db, k(), { patientId: patient }));
  await as(env, t, b, "fo_cashier", (db) => issueKasirInvoice(db, k(), inv2, [{ itemId: tpl!.item, quantity: 1 }]));
  await as(env, t, b, "fo_cashier", (db) => receivePayment(db, k(), inv2, [{ method: "cash", amount: 200_000, cashTendered: 200_000 }]));
  const session2 = (await env.owner.query(`select s.id from package_sessions s join packages p on p.id = s.package_id where p.invoice_id = $1 order by s.seq limit 1`, [inv2])).rows[0].id as string;
  const { substitutionId: substitution } = await as(env, t, b, "fo_cashier", (db) => requestSubstitution(db, k(), session2, tpl!.service2, "Seed"));
  await as(env, t, b, "doctor", (db) => decideSubstitution(db, k(), substitution, true, null));
  env.victimSecret(substitution);
  // MF-5: a member level of B
  const levelName = `Rahasia ${t.slice(0, 6)} ${n}`;
  const level = await as(env, t, b, "owner", (db) => createLevel(db as never, k(), { name: levelName, deposit: 10_000, percent: 5, days: 30, itemIds: [] }));
  const platformName = `Rahasia ${t.slice(-6)} ${n}`;
  const platform = await as(env, t, b, "owner", (db) => addPlatform(db as never, k(), platformName));
  const offer = await as(env, t, b, "owner", (db) => createOffer(db as never, k(), { platformId: platform, name: `Penawaran ${platformName}`, itemId: tpl.service2, price: 1_000 }));
  const machineName = `EDC Rahasia ${t.slice(-6)} ${n}`;
  const machine = await as(env, t, b, "owner", (db) => addMachine(db as never, k(), { kind: "edc", branchId: b, name: machineName, bank: null, usualDays: 1, feePercent: 0.7 }));
  for (const x of [level, levelName, platform, platformName, offer, machine, machineName]) env.victimSecret(x);
  const r = { name, mrn: row.mrn as string, patient, pkg, version: tpl.version, versionName: tpl.versionName, visit, session, service: tpl.service, draft,
    item: tpl.item, beneficiary, child2, schedule, service2: tpl.service2, substitution, level, levelName, platform, platformName, offer, machine, machineName, receipt, shift };
  latest.set(t, r);
  return r;
}
const outcome = (p: Promise<unknown>) => p.then(() => "done", (e) => (e instanceof CommandError ? e.code : Promise.reject(e)));
const notFound = (e: unknown) => (e instanceof CommandError && (e.code === "ERR_NOT_FOUND" || e.code === "ERR_FORBIDDEN") ? { status: 404, body: null } : Promise.reject(e));
const marker = (env: IsolationEnv) => latest.get(env.victim.tenantId)?.name ?? "";
const ok = (x: unknown) => ({ status: 200, body: JSON.parse(JSON.stringify(x)) });
const route = (id: string, expect: "filtered" | "not-found", m: (env: IsolationEnv) => string, run: (env: IsolationEnv, v: Seed) => Promise<{ status: number; body: unknown }>) =>
  ({ kind: "route" as const, id, expect, marker: m, async run(env: IsolationEnv) { const v = await victim(env); return run(env, v) as never; } });

export default defineCases(
  // The search for B's patient by name and by MRN finds nothing in the caller's tenant.
  route("/kasir/paket-saldo", "filtered", marker, (env, v) => asMine(env, "fo_cashier", async (db) =>
    ok([...(await searchPatients(db as never, v.name)), ...(await searchPatients(db as never, v.mrn))]))),
  route("/kasir/paket-saldo/[patientId]", "not-found", marker, async (env, v) => {
    // HYG-AUDIT-22: the page also reads the Tukar Sesi states (package_substitution_states); B's patient is not found there either.
    const swaps = await asMine(env, "fo_cashier", (db) => sessionSubstitutions(db as never, v.patient).then((x) => JSON.parse(JSON.stringify(x)), (e) => (e instanceof CommandError ? e.code : Promise.reject(e))));
    return asMine(env, "owner", (db) => patientPackages(db as never, v.patient).then((x) => ok({ packages: x, swaps }), (e) => Promise.resolve(notFound(e)).then((r) => ({ ...r, body: { swaps } }))));
  }),
  // MW-13: the card to print reads the same packages of one patient
  route("/kasir/paket-saldo/[patientId]/kartu", "not-found", marker, (env, v) => asMine(env, "fo_cashier", (db) => patientPackages(db as never, v.patient).then(ok, notFound))),
  // MF-5: Jadi Member of B's patient, and the levels of B
  route("/kasir/paket-saldo/[patientId]/member", "not-found", (env) => latest.get(env.victim.tenantId)?.levelName ?? "", (env, v) => asMine(env, "fo_cashier", (db) => patientMember(db as never, v.patient).then(ok, notFound))),
  route("/katalog/member", "filtered", (env) => latest.get(env.victim.tenantId)?.levelName ?? "", (env) => asMine(env, "owner", (db) => memberLevels(db as never)).then(ok)),
  route("/katalog/member/baru", "filtered", () => "Layanan Rahasia Paket", (env) => asMine(env, "owner", (db) => promoItems(db as never)).then(ok)),
  {
    kind: "action",
    id: "app/(app)/katalog/member/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.levelName ?? "",
    async run(env) {
      const v = await victim(env);
      const attempts = {
        create: await outcome(asMine(env, "owner", (db) => createLevel(db as never, crypto.randomUUID(), { name: `Coba ${v.levelName}`.slice(0, 40), deposit: 10_000, percent: 5, days: 30, itemIds: [v.service] }))),
        end: await outcome(asMine(env, "owner", (db) => endLevel(db as never, v.level))),
      };
      return { attempts, body: { ...attempts, read: await asMine(env, "owner", (db) => memberLevels(db as never)) } };
    },
  },
  // MF-7: the machines of B: not listed, not changed, not chosen for a payment, no slip on them
  route("/keuangan/mesin", "filtered", (env) => latest.get(env.victim.tenantId)?.machineName ?? "", (env) => asMine(env, "owner", (db) => paymentMachines(db as never)).then(ok)),
  {
    kind: "action",
    id: "app/(app)/keuangan/mesin/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.machineName ?? "",
    async run(env) {
      const v = await victim(env);
      const attempts = {
        choose: await outcome(asMine(env, "owner", (db) => chooseMachines(db as never, v.receipt, [{ seq: 1, machine: v.machine }]))),
        shift: await outcome(asMine(env, "owner", (db) => shiftMachines(db as never, v.shift))),
        slip: await outcome(asMine(env, "fo_cashier", (db) => saveSlips(db as never, crypto.randomUUID(), v.shift, [{ machineId: v.machine, total: 1, reason: "coba" }]))),
        set: await outcome(asMine(env, "owner", (db) => setMachine(db as never, v.machine, { active: false }))),
      };
      return { attempts, body: { ...attempts, read: await asMine(env, "owner", (db) => paymentMachines(db as never)), days: await asMine(env, "owner", (db) => openDays(db as never, null)) } };
    },
  },
  // MF-6: the voucher platforms of B, and their offers
  route("/katalog/voucher-platform", "filtered", (env) => latest.get(env.victim.tenantId)?.platformName ?? "", (env) => asMine(env, "owner", (db) => voucherPlatforms(db as never)).then(ok)),
  {
    kind: "action",
    id: "app/(app)/katalog/voucher-platform/actions",
    marker: (env) => latest.get(env.victim.tenantId)?.platformName ?? "",
    async run(env) {
      const v = await victim(env);
      const attempts = {
        switch: await outcome(asMine(env, "owner", (db) => switchPlatform(db as never, v.platform, false))),
        offer: await outcome(asMine(env, "owner", (db) => createOffer(db as never, crypto.randomUUID(), { platformId: v.platform, name: "Coba penawaran", itemId: v.service, price: 900 }))),
        end: await outcome(asMine(env, "owner", (db) => endOffer(db as never, v.offer))),
      };
      return { attempts, body: { ...attempts, read: await asMine(env, "owner", (db) => voucherPlatforms(db as never)) } };
    },
  },
  // Isi Paket: B's package version (its id is the marker) is not found in the caller's tenant.
  route("/kasir/paket-saldo/isi-paket", "not-found", (env) => latest.get(env.victim.tenantId)?.version ?? "",
    (env, v) => asMine(env, "owner", (db) => packageContents(db as never, v.version).then(ok, notFound))),
  {
    kind: "action",
    id: "app/(app)/kasir/paket-saldo/actions",
    marker,
    async run(env) {
      const v = await victim(env);
      const k = () => crypto.randomUUID();
      const attempts = {
        // the seeded reservation released, then reserved again (B paid for one session), then the package cancelled
        release: await outcome(asMine(env, "fo_cashier", (db) => releaseSession(db as never, k(), v.session))),
        reserve: await outcome(asMine(env, "fo_cashier", (db) => reserveSession(db as never, k(), v.pkg, v.visit))),
        topUp: await outcome(asMine(env, "fo_cashier", (db) => topUpBalance(db as never, k(), v.patient, null, { method: "cash", amount: 1_000, cashTendered: 1_000 }))),
        member: await outcome(asMine(env, "fo_cashier", (db) => joinMember(db as never, k(), v.patient, null, v.level, { method: "cash", amount: 10_000, cashTendered: 10_000 }))),
        // a sold version's contents are frozen even for B: the attempt is on a fresh unsold version of B (seeded below)
        contents: await outcome(asMine(env, "owner", (db) => setPackageContents(db as never, k(), v.draft, [{ serviceItemId: v.service, count: 1 }]))),
        // T-082 (before the cancel, on an active package): B's sharing switch and B's beneficiaries. As B the release above freed
        // the reservation, so the beneficiary can be removed; a second beneficiary is added (B's second seeded child); the read covers the switch.
        addBeneficiary: await outcome(asMine(env, "fo_cashier", (db) => addBeneficiary(db as never, k(), v.pkg, v.child2, "Coba lintas"))),
        shareRead: await outcome(asMine(env, "owner", (db) => packageSharing(db as never, v.item))),
        removeBeneficiary: await outcome(asMine(env, "fo_cashier", (db) => removeBeneficiary(db as never, k(), v.beneficiary, "Coba lintas"))),
        share: await outcome(asMine(env, "owner", (db) => setPackageSharing(db as never, k(), v.item, true, "Coba lintas"))),
        // T-083: B's schedule read, replaced and cancelled
        scheduleRead: await outcome(asMine(env, "fo_cashier", (db) => instalmentSchedules(db as never, { packageId: v.pkg }))),
        // the seeded schedule cancelled first (as B a replace would cancel it as "replaced"), then a new one set
        scheduleCancel: await outcome(asMine(env, "fo_cashier", (db) => cancelInstalmentSchedule(db as never, k(), v.schedule))),
        scheduleSet: await outcome(asMine(env, "fo_cashier", (db) => setInstalmentSchedule(db as never, k(), { packageId: v.pkg },
          [{ dueOn: new Date(Date.now() + 12 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }), amount: 40_000 }]))),
        // HYG-AUDIT-22 Tukar Sesi (before the cancel): a swap on B's reserved session, and Tagih Selisih for B's approved dearer swap
        substitution: await outcome(asMine(env, "fo_cashier", (db) => requestSubstitution(db as never, k(), v.session, v.service2, "Coba lintas"))),
        bill: await outcome(asMine(env, "fo_cashier", async (db) => {
          const { invoiceId } = await openKasirInvoice(db as never, k(), { patientId: v.patient });
          return issueKasirInvoice(db as never, k(), invoiceId, [{ itemId: v.service2, quantity: 1, substitutionId: v.substitution }]);
        })),
        cancel: await outcome(asMine(env, "owner", (db) => cancelPackage(db as never, k(), v.pkg, "Coba lintas"))),
      };
      const read = await asMine(env, "owner", (db) => patientPackages(db as never, v.patient).then((x) => x.patient?.name ?? null, () => null));
      return { attempts, body: { ...attempts, read } };
    },
  },
);
