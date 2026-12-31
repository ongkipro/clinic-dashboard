// The office of the demo: rosters of the people without a room, complaints the desk hears, leads of today, SATUSEHAT through the
// mock of the app (nothing leaves this computer), the clinic's own web address, and the pages of the console that no other plan fills. Real commands on the clock of clock.ts.
import { flagComplaint } from "../../src/modules/clinical/complaints/complaints.ts";
import { runAutomationScan } from "../../src/modules/crm/automation/automation.ts";
import { recordLeadContact, updateLead } from "../../src/modules/crm/leads/leads.ts";
import { mockSatusehatPort } from "../../src/modules/integrations/satusehat/mock.ts";
import { linkPractitioner, runSatusehatSync, setCredentials } from "../../src/modules/integrations/satusehat/satusehat.ts";
import { takeSample } from "../../src/modules/inventory/samples.ts";
import { receiveCosted } from "../../src/modules/inventory/costing/costing.ts";
import { holdBatch, setLevel } from "../../src/modules/inventory/stock.ts";
import { sealIdentity } from "../../src/modules/patients/patients.ts";
import { makeKey, newSecret } from "../../src/modules/public-api/keys.ts";
import { branchRooms, updateProfile, upsertRoom } from "../../src/modules/org/branches/branches.ts";
import { addDomain, consoleDomains, consoleDomainStep, dueDomains, observeDomain } from "../../src/modules/public-site/domains/db.ts";
import { setWeek, type ShiftRow } from "../../src/modules/scheduling/rosters/rosters.ts";
import { openSession } from "../../src/modules/vendor/support/support.ts";
import { call, type ConsoleCall } from "../../src/modules/vendor/tenants/tenants.ts";
import { CONTRACT } from "../../src/site-designs/_contract.ts";
import { type Actor, key, type timeline, wib, type World } from "./life.ts";
import type { ConsoleSide } from "./more-console.ts";

const MIN = 60_000;
/** The people of the office: Monday to Friday at the first branch (hours.ts marks their Datang and Pulang). */
export const office = (w: World): Actor[] => [w.staff.MGR, w.staff.FH, w.staff.RO, w.staff.PH, w.staff.CS, w.staff.FIN, w.staff.MKT, w.staff.PUR, w.staff.AP];
export const OFFICE_HOURS = ["09:00", "17:00"] as const;
export const weekday = (day: string) => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

export function planEveryOffice(w: World, t: ReturnType<typeof timeline>) {
  const { as, b1, b2 } = w, { OWN, MGR, PH, CS } = w.staff;
  const past = (day: number, hhmm: string, run: () => Promise<void>) => { if (wib(w.day(day), hhmm) <= w.realNow() - MIN && day >= -w.days) t.plan(wib(w.day(day), hhmm), run); };
  const id = async (what: string, sql: string, args: unknown[]) => {
    const r = (await w.owner.query<{ id: string }>(sql, args)).rows[0];
    if (!r) throw new Error(`demo seed: ${what} is not there`);
    return r.id;
  };

  past(-w.days, "06:55", async () => {
    // Finance, marketing, purchasing and the head office belong to no branch: they have no roster of one, only their Datang and Pulang.
    const at = (await w.owner.query<{ staff_id: string }>(`select staff_id from staff_branches where branch_id = $1`, [b1])).rows.map((r) => r.staff_id), people = office(w).filter((p) => at.includes(p.staffId));
    for (let d = -w.days; d <= 27; d++) {
      const monday = w.day(d);
      if (new Date(`${monday}T00:00:00Z`).getUTCDay() !== 1) continue;
      const rows: ShiftRow[] = [0, 1, 2, 3, 4].flatMap((n) => people.map((p) => ({ staffId: p.staffId, date: w.day(d + n), starts: OFFICE_HOURS[0], ends: OFFICE_HOURS[1], kind: "work" as const })));
      await as(MGR, (db) => setWeek(db, b1, monday, people.map((p) => p.staffId), rows), { branchId: b1 });
    }
  });

  // ── What patients say at the desk ──
  past(-2, "12:25", async () => {
    for (const [branch, who, category, summary] of [[b1, w.fo[b1], "waktu_tunggu", "Menunggu 25 menit lewat jam janji, sudah dijelaskan dan diterima"], [b2, w.fo[b2], "tagihan", "Struk paket tidak mencantumkan sisa sesi, minta dikirim ulang"], [b1, w.teams[0].bc, "lainnya", "Ingin dihubungi lewat pesan saja, dua kali ditelepon saat rapat"]] as const) {
      const patientId = await id("a patient of the desk", `select patient_id as id from visits where branch_id = $1 and closed_at is not null order by checked_in_at desc offset $2 limit 1`, [branch, who === w.teams[0].bc ? 9 : 4]);
      await as(who, (db) => flagComplaint(db, key(), { patientId, kind: "layanan", source: "staff_flag", summary, category, branchId: branch }), { branchId: branch });
    }
  });

  // ── Lead ── one is late to be called back, two were called today
  past(-4, "14:20", async () => {
    const l = await id("a lead to call back", `select id from leads where stage in ('contacted','new') and branch_id = $1 order by created_at desc limit 1`, [b1]);
    await as(CS, (db) => recordLeadContact(db, key(), l, { result: "minta_dihubungi_lagi", nextOn: w.day(-2), note: "Minta ditelepon lagi lusa" }));
  });
  t.plan(w.realNow() - 9 * MIN, async () => {
    for (const [n, team] of w.teams.entries()) {
      const branchId = n === 0 ? b1 : b2;
      const lead = await id("a new lead of the branch", `select id from leads where branch_id = $1 and stage = 'new' and assignee_staff_id is null order by created_at limit 1`, [branchId]);
      await as(CS, (db) => updateLead(db, lead, { action: "assign", staffId: team.bc.staffId }));
      await as(team.bc, (db) => recordLeadContact(db, key(), lead, { result: "dijawab", note: "Tertarik facial, menunggu jadwal kerja" }), { branchId });
    }
  });
  // A few masks whose date has passed: set apart on the first day (the shortest date would be sold first), waiting to be destroyed.
  t.plan(wib(w.day(-w.days), "16:50"), async () => {
    const o = { branchId: b1 }, item = w.stock.get("PRD-MASK-HYD")!;
    const { batchId } = await as(PH, (db) => receiveCosted(db, key(), b1, { itemId: item, batchNo: "MSK-LAMA", expiry: w.day(-1), quantity: "3", reason: "stok_awal", unitCost: w.costs.get("PRD-MASK-HYD")! }), o);
    await as(PH, (db) => holdBatch(db, key(), batchId, "quarantined", "Tanggal kedaluwarsa dekat, dipisahkan"), o);
  });

  past(-24, "15:35", async () => {
    const depot = w.mainDepot[b2], batch = await id("a sunscreen of Menteng", `select b.id from stock_batches b join batch_holdings h on h.batch_id = b.id where b.item_id = $1 and h.depot_id = $2 and h.quantity >= 2 order by b.expiry limit 1`, [w.stock.get("PRD-SUN-50"), depot]);
    await as(PH, (db) => takeSample(db, key(), { batchId: batch, depotId: depot, quantity: "1", usedBy: w.teams[1].bc.staffId, note: "Contoh untuk konsultasi" }), { branchId: b2 });
  });

  // Two products of each branch stand below what the pharmacist wants to keep.
  past(-4, "10:30", async () => {
    for (const branch of [b1, b2]) {
      const rows = (await w.owner.query<{ item: string; n: string }>(`select b.item_id as item, sum(h.quantity)::text as n from stock_batches b join batch_holdings h on h.batch_id = b.id
        where h.depot_id = $1 and b.state = 'active' and b.item_id = any($2) group by b.item_id having sum(h.quantity) > 0 order by sum(h.quantity), b.item_id limit 2`, [w.mainDepot[branch], [...w.products.keys()].filter((c) => c.startsWith("PRD-")).map((c) => w.stock.get(c)!)])).rows;
      for (const r of rows) await as(PH, (db) => setLevel(db, key(), branch, r.item, String(Math.ceil(Number(r.n)) + 6), String(Math.ceil(Number(r.n)) + 24)), { branchId: branch });
    }
  });

  // ── SATUSEHAT ── the port of the app that keeps everything in memory: most visits are accepted, a few persons are not found, one answer is refused
  const port = mockSatusehatPort(), find = port.searchPatientByNik.bind(port);
  let asked = 0;
  port.searchPatientByNik = async (token, env, nik) => {
    const p = (await w.owner.query(`select t.id as tenant from tenants t join branches b on b.tenant_id = t.id where b.id = $1`, [b1])).rows[0];
    const sealed = await as(OWN, (db) => sealIdentity(db, p.tenant, "nik", nik));
    const r = (await w.owner.query(`select full_name, birth_date::text as born, sex from patients where identity_bidx = $1`, [sealed.bidx])).rows[0];
    if (r && ++asked % 23 !== 0) port.patients.set(nik, [{ ihs: `P0${String(2_000_000_000 + asked)}`, name: r.full_name, birthDate: r.born, gender: r.sex }]);
    return find(token, env, nik);
  };
  past(-29, "10:40", async () => {
    await as(OWN, (db) => updateProfile(db, b1, { satusehat_org_id: "100025401" }));
    const rooms = await as(OWN, (db) => branchRooms(db, b1));
    for (const [n, r] of rooms.entries()) await as(OWN, (db) => upsertRoom(db, b1, { id: r.id, name: r.name, kind: r.kind, satusehatLocationId: `loc-kmg-000${n + 1}` }));
    await as(OWN, (db) => setCredentials(db, key(), { branchId: b1, environment: "sandbox", organizationId: "100025401", clientId: "klien-contoh-kemang", clientSecret: "rahasia-contoh-kemang" }));
    for (const [n, team] of w.teams.entries()) await as(OWN, (db) => linkPractitioner(db, key(), { staffId: team.doc.staffId, ihs: `N1000040${n + 1}` }));
  });
  for (let d = -28; d < 0; d++) past(d, "22:10", async () => {
    if (d === -3) port.next("create", { kind: "http_4xx", code: "invalid", path: "Encounter.period" });
    for (let n = 0; n < 60; n++) if ((await runSatusehatSync(w.pool, { port })).leased === 0) break;
  });
  for (let d = -10; d <= 0; d++) past(d, "09:05", async () => void (await runAutomationScan(w.pool)));

  // ── The clinic's own address on the web ── one works, one waits for its record at the domain seller; the subdomain stays the main address
  const facts = { proof: "yes", target: "yes", probe: true, provider: { id: "contoh-1", status: "active", ssl: "active" } };
  const observe = async (name: string, x: object) => { for (const d of await dueDomains(w.pool, 40)) if (d.name === name) await observeDomain(w.pool, d.id, x); };
  past(-16, "13:15", async () => {
    await as(OWN, (db) => addDomain(db, "klinik-contoh-estetika.test", "www", false));
    for (const minutes of [6, 14, 30, 70, 140, 1_500]) t.plan(Date.now() + minutes * MIN, () => observe("www.klinik-contoh-estetika.test", facts));
  });
  past(-1, "14:45", async () => {
    await as(OWN, (db) => addDomain(db, "estetika-contoh-baru.test", "bare", false));
    // the www name waits for the protection of its forms, the bare name for its record at the seller
    t.plan(Date.now() + 8 * MIN, () => observe("www.estetika-contoh-baru.test", { ...facts, provider: { id: "contoh-2", status: "active", ssl: "active" } }));
    t.plan(Date.now() + 9 * MIN, () => observe("estetika-contoh-baru.test", { proof: "yes", target: "no" }));
  });
}

/** The console: features of one clinic, its connection for another website, a design to look at, a refused step and a session that runs. */
export function planEveryConsole(s: ConsoleSide, t: ReturnType<typeof timeline>) {
  const { owner: po, onboarding: onb } = s.team, db = s.pool, tenant = s.own.tenantId;
  const must = async (what: string, r: Promise<{ ok: boolean; code?: string; reason?: string }>) => { const x = await r; if (!x.ok) throw new Error(`demo seed console, ${what}: ${x.code} (${x.reason ?? ""})`); };
  // The functions behind Fitur Khusus Klinik and Desain Situs (site-designs.ts): that module loads the designs themselves, with their style sheets, which Node cannot read.
  const flag = (c: ConsoleCall, name: string, on: boolean, reason: string) => call<object>(db, `select vendor_console_flag_set($1, $2, $3, $4, $5, $6, $7) as r`, [c.token, c.ip, tenant, name, on, "DEC-384", reason], { tenant });
  const at = (n: number, hhmm: string, run: () => Promise<void>) => { if (wib(s.day(n), hhmm) <= s.realNow() - MIN) t.plan(wib(s.day(n), hhmm), run); };
  at(-13, "10:15", async () => {
    await must("flag", flag(await po(), "public_api", true, "Klinik menampilkan jam kosong di situs lain miliknya"));
    await must("flag", flag(await po(), "site_custom_design", true, "Klinik meminta desain situs sendiri"));
  });
  at(-12, "11:05", async () => {
    await s.inClinic(s.own, "owner", undefined, (c) => makeKey(c, { kind: "server", name: "Aplikasi loyalti (contoh)", scopes: ["site:read", "slots:read"], origins: [], until: s.day(180) }, newSecret("server")));
    await must("design", (async (c) => call(db, `select vendor_console_site_design_step($1, $2, $3, 'preview', 'contoh-studio', $4, '', '') as r`, [c.token, c.ip, tenant, CONTRACT], { tenant }))(await po()));
  });
  // The clinic's own domain (planEveryOffice): one of the team puts it on the protection of the forms, another one confirms it.
  const domain = async (step: "record" | "confirm", who: () => Promise<ConsoleCall>) => {
    const list = await consoleDomains(db, await who());
    if (!list.ok) throw new Error(`demo seed console, domains: ${list.code}`);
    const row = list.data.rows.find((x) => JSON.stringify(x).includes("klinik-contoh-estetika.test"));
    await must("domain", consoleDomainStep(db, await who(), row!.id, step, "turnstile", null));
  };
  at(-16, "15:55", () => domain("record", onb));
  at(-16, "16:20", () => domain("confirm", po));
  t.plan(s.realNow() - 4 * MIN, async () => {
    await must("support", openSession(db, await s.team.support(), { tenantId: tenant, purpose: "Membantu memeriksa ruang yang tidak tampil di jadwal Menteng.", scope: ["public.branches", "public.rooms"], minutes: 120 }));
  });
  // Penyiapan klinik may not switch a feature: refused and kept in the log.
  at(-8, "15:10", async () => void (await flag(await onb(), "public_api", false, "Dicoba dari akun penyiapan")));
}
