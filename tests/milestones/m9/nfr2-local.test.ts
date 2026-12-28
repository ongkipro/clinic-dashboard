// NFR-2, local baseline: how long a booking (p95 < 500 ms), the finish of a treatment (p95 < 2 s) and the Owner's dashboard (p95 < 2 s) take with a year of rows in the clinic. Runs only when
// asked, because it needs some minutes and about 2 GB in the test database:
//   RUN_NFR2=1 TEST_DATABASE_URL=<scratch PostgreSQL> pnpm vitest run --reporter=verbose tests/milestones/m9/nfr2-local.test.ts     (NFR2_VISITS: visits in the year; 36500 is 100 a day, the 300 a day of NFR-2 is 109500)
// A local figure, never the staging result: one caller at a time, no network and no web server. The one-minute load of the machine stands beside each figure: under load it is no result. Time counts from resolving the actor to the commit, through
// the module functions the screens call. The year is one real visit (sale, exam, consent, material, treatment, booking) copied to other days with new ids, so
// every table that visit writes to grows; triggers are off for the copy only. Synthetic data (MIG-2).
import { loadavg } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leagueIn, summaryIn } from "../../../src/app/(app)/ringkasan/owner/load";
import { decideApproval } from "../../../src/modules/approvals/approvals";
import { publish } from "../../../src/modules/catalog/catalog";
import { createRule, decideRuleVersion } from "../../../src/modules/commission/commission";
import { receiveCosted } from "../../../src/modules/inventory/costing/costing";
import { createDepot } from "../../../src/modules/inventory/depots/depots";
import { issueMaterials, requestMaterials } from "../../../src/modules/inventory/materials/materials";
import { saveItem } from "../../../src/modules/inventory/stock";
import { setHours, setServices, upsertRoom } from "../../../src/modules/org/branches/branches";
import { reserveSession } from "../../../src/modules/packages/packages";
import { book, slots } from "../../../src/modules/scheduling/booking/booking";
import { setWeek } from "../../../src/modules/scheduling/rosters/rosters";
import { finishTreatment, startTreatment } from "../../../src/modules/treatment/treatment";
import { addDays, dayAt, key, packageWorld, type PackageWorld } from "../../packages/package-world";
import { percentile } from "./nfr-probes.mjs";

const RUNS = 200, DASHBOARDS = 20, YEAR = 365, VISITS = Number(process.env.NFR2_VISITS ?? 36_500), PATIENTS = 6_000, CHUNK = 5_000;
const LIMIT = { booking: 500, finish: 2_000, dashboard: 2_000 };

describe.skipIf(process.env.RUN_NFR2 !== "1")("NFR-2 local baseline with a year of data", () => {
  let w: PackageWorld;
  let pkgItem: string; let serum: string; let main: string; let depot: string; let talk: { itemId: string; versionId: string };
  const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;
  const doc = () => ({ ...w.DOC, branch: w.A.b1 });
  const report = (what: string, ms: number[], limit: number) => {
    const p = (n: number) => Math.round(percentile(ms, n)!);
    console.log(`NFR-2 local ${what}: n=${ms.length} p50=${p(50)} ms p95=${p(95)} ms max=${p(100)} ms (limit p95 < ${limit} ms; load ${loadavg()[0].toFixed(1)})`);
  };

  // One visit up to a started treatment with its material in the room; `finish` ends it.
  async function started() {
    const pid = await w.patient(w.A, w.A.b1);
    const { pkg } = await w.sell(w.FO, pid, pkgItem, 1_000_000);
    const { v, items } = await w.visitWith(pid, w.A.b1, [w.facialV]);
    await w.as(w.FO, (db) => reserveSession(db, key(), pkg, v));
    const { requestId } = await w.as(doc(), (db) => requestMaterials(db, key(), { visitId: v, roomDepotId: depot, planItemId: items[0], lines: [{ itemId: serum, quantity: "1" }] }));
    await w.as(w.PH, (db) => issueMaterials(db, key(), requestId, { fromDepotId: main }));
    const { executionId } = await w.as(doc(), (db) => startTreatment(db, key(), v, { planItemId: items[0], performerId: w.DOC.staffId, identityConfirmed: true, materialRequestId: requestId }));
    return { pid, v, finish: () => w.as(doc(), (db) => finishTreatment(db, key(), executionId, { outcome: "completed", materials: { [requestId]: [{ itemId: serum, quantity: "1" }] } })) };
  }
  const free = (date: string) => w.as(w.FO, (db) => slots(db, { branchId: w.A.b1, versionId: talk.versionId, date }));
  const booking = (patientId: string, startsAt: Date) => w.as(w.FO, (db) => book(db, key(), { branchId: w.A.b1, patientId, versionId: talk.versionId, startsAt, channel: "phone" }));

  // Every row written since transaction `since`, copied VISITS times over the year before.
  async function year(since: string) {
    const src: { t: string; n: number }[] = [];
    // shared by every visit of the year and not copied: a price version and the open shift. Copied rows keep pointing at the real ones (with new ids they pointed at nothing, and the readers dropped them early).
    const SHARED = ["catalog_versions", "cash_shifts"];
    for (const { t } of await q(`select c.table_name::text t from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
         where c.table_schema = 'public' and c.column_name = 'tenant_id' and b.table_type = 'BASE TABLE' and c.table_name <> all($1) order by 1`, [SHARED])) {
      await q(`create temp table "src_${t}" as select * from public."${t}" where tenant_id = $1 and xmin::text::bigint >= $2`, [w.A.tenantId, since]);
      const n = Number((await q(`select count(*) from "src_${t}"`))[0].count);
      if (n > 0) src.push({ t, n });
    }
    await q(`create temp table own_ids (id uuid primary key, patient boolean)`);
    for (const { t } of src) {
      if ((await q(`select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'id' and data_type = 'uuid'`, [t])).length)
        await q(`insert into own_ids select id, $1 from "src_${t}" on conflict do nothing`, [t === "patients"]);
    }
    await q(`create function pg_temp.remap(p uuid, g integer) returns uuid language sql stable as $$
      select coalesce((select md5(o.id::text || case when o.patient then g % ${PATIENTS} else g end)::uuid from own_ids o where o.id = p), p) $$`);
    const triggers = await q(`select c.relname::text t, g.tgname::text name, g.tgenabled::text as on from pg_trigger g join pg_class c on c.oid = g.tgrelid
       where not g.tgisinternal and g.tgenabled <> 'D' and c.relname = any($1)`, [src.map((s) => s.t)]);
    for (const x of triggers) await q(`alter table public."${x.t}" disable trigger "${x.name}"`);
    await q(`set session_replication_role = replica`); // no foreign key checks during the copy
    const done: Record<string, number> = {}, failed: string[] = [];
    for (const { t } of src) {
      const cols = await q(`select a.attname::text name, format_type(a.atttypid, null) type,
           exists (select 1 from pg_index i where i.indrelid = a.attrelid and i.indisunique and a.attnum = any(i.indkey)) uniq
         from pg_attribute a where a.attrelid = $1::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and a.attidentity = ''`, [`public."${t}"`]);
      const shift = `make_interval(days => 1 + g % ${YEAR}, mins => (g / ${YEAR}) * 7)`;
      const past = `((now() at time zone 'Asia/Jakarta')::date - (1 + g % ${YEAR}))`;
      const value = (c: { name: string; type: string; uniq: boolean }) => {
        const n = `s."${c.name}"`;
        if (c.name === "item_id" && /^(stock|batch)_/.test(t)) return `md5(${n}::text || (g % 50))::uuid`; // other items, so the counts and the cost of the one in use stay true
        if (c.type === "uuid") return c.name === "resource_id" ? `md5(${n}::text || g)::uuid` : `pg_temp.remap(${n}, g)`; // copied room time is nobody's: 100 visits a day do not fit in one room
        if (c.type === "timestamp with time zone") return `${n} - ${shift}`;
        if (c.type === "date") return `${n} - (1 + g % ${YEAR})`;
        if (c.type === "tstzrange") return `tstzrange(lower(${n}) - ${shift}, upper(${n}) - ${shift}, '[)')`;
        if (c.uniq && c.type === "text" && c.name === "mrn") return `'RM-' || (2000000000000 + g % ${PATIENTS})::text`;
        if (c.uniq && c.type === "text" && c.name === "identity_bidx") return `substr(md5(g::text) || md5(g::text || 'b'), 1, 43)`;
        if (c.uniq && c.type === "text" && c.name === "number") return `regexp_replace(${n}, '[0-9]{6}-[0-9]+$', '') || to_char(${past}, 'YYYYMM') || '-' || lpad((extract(day from ${past}) * ${Math.ceil(VISITS / YEAR)} + g / ${YEAR})::text, 4, '0')`; // numbered per month, as kasir_next_number
        if (c.uniq && c.type === "text" && /(^|_)(key|hash|token)$/.test(c.name)) return `${n} || '-' || g`;
        if (t === "audit_events" && c.name === "seq") return `(select max(x.seq) from public.audit_events x) + g * 1000 + s.seq`;
        return n;
      };
      done[t] = 0;
      for (let from = 1; from <= VISITS; from += CHUNK) {
        try {
          done[t] += (await w.h.admin.query(`insert into public."${t}" (${cols.map((c) => `"${c.name}"`).join(", ")})
             select ${cols.map((c) => value(c as never)).join(", ")} from "src_${t}" s, generate_series(${from}, ${Math.min(VISITS, from + CHUNK - 1)}) g on conflict do nothing`)).rowCount ?? 0;
        } catch (e) {
          failed.push(`${t}: ${(e as Error).message}`);
          break;
        }
      }
    }
    await q(`set session_replication_role = origin`);
    for (const x of triggers) await q(`alter table public."${x.t}" enable ${x.on === "A" ? "always " : x.on === "R" ? "replica " : ""}trigger "${x.name}"`);
    await q(`analyze`);
    console.log(`NFR-2 local year: ${VISITS} visits; rows copied ${JSON.stringify(done)}; database ${(await q(`select pg_size_pretty(pg_database_size(current_database())) s`))[0].s}`);
    if (failed.length) console.log(`NFR-2 local, not copied: ${failed.join(" | ")}`);
    return done;
  }

  beforeAll(async () => {
    w = await packageWorld();
    pkgItem = await w.packageItem("NFR-P", 1_000_000, [{ serviceItemId: w.facial, count: 2 }]);
    const r = await w.as(w.FIN, (db) => createRule(db, key(), { contributionType: "performer", name: "Pelaksana", kind: "fixed", fixedAmount: 50_000 }));
    await w.as(w.OWN, (db) => decideRuleVersion(db, key(), r.versionId, "activate"));
    const cat = (await w.as(w.OWN, (db) => publish(db, { kind: "material", code: "NFR-S" }, { name: "Serum Ampul", tax_category: "taxable_goods", tax_basis: "Barang", normal_price: 1_000 } as never, "Bahan"))).itemId;
    serum = (await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: cat, unit: "ampul", storage: "ruang", highValue: false, active: true } as never))).itemId;
    main = (await q(`select id from depots where branch_id = $1 and is_default`, [w.A.b1]))[0].id;
    const roomId = (await q(`insert into rooms (tenant_id, branch_id, name, kind) values ($1, $2, 'Ruang NFR', 'treatment') returning id`, [w.A.tenantId, w.A.b1]))[0].id;
    depot = (await w.as(w.PH, (db) => createDepot(db, key(), { branchId: null, name: "Depot NFR", kind: "ruang", roomId }))).depotId;
    await w.as(w.PH, (db) => receiveCosted(db, key(), null, { itemId: serum, batchNo: "NFR-1", expiry: dayAt(300), quantity: "1000", reason: "stok_awal", unitCost: 1_000 }));
    const t = await w.as(w.OWN, (db) => publish(db, { kind: "service", code: "NFR-K" }, {
      name: "Konsultasi NFR", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 100_000, category: "consultation", prep_min: 0, treatment_min: 30, buffer_min: 0,
      indications: "Indikasi", contraindications: "Kontra", consent_template: "Templat", delegation: "Dokter", aftercare_text: "Perawatan", eligibility: [{ role: "doctor", mode: "performs" }],
      resources: [{ kind: "room", code: "consultation" }] } as never, "Layanan baru"));
    if (t.approvalId) await w.as(w.FH, (db) => decideApproval(db, t.approvalId!, true));
    talk = { itemId: t.itemId, versionId: t.versionId };
    await w.as(w.OWN, (db) => setHours(db, w.A.b1, [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "23:45" }))));
    await w.as(w.OWN, (db) => upsertRoom(db, w.A.b1, { name: "Konsul", kind: "consultation" }));
    await w.as(w.OWN, (db) => setServices(db, w.A.b1, [talk.itemId, w.facial]));
    const monday = addDays(dayAt(), 7 - ((new Date(`${dayAt()}T12:00:00Z`).getUTCDay() + 6) % 7));
    await w.as(w.OWN, (db) => setWeek(db, w.A.b1, monday, [w.DOC.staffId], [0, 1, 2, 3, 4, 5, 6].map((i) => ({ staffId: w.DOC.staffId, date: addDays(monday, i), starts: "00:00", ends: "23:45", kind: "work" as const }))));

    const since = (await q(`select pg_current_xact_id()::text x`))[0].x as string;
    const one = await started();
    await one.finish();
    await booking(one.pid, (await free(addDays(monday, 6))).at(-1)!.startsAt);
    await q(`update visits set closed_at = now(), closed_by = checked_in_by where id = $1`, [one.v]);
    const copied = await year(since);
    for (const t of ["visits", "appointments", "treatment_executions", "invoices"]) expect(copied[t], t).toBeGreaterThanOrEqual(VISITS);
  }, 3_600_000);
  afterAll(() => w?.close());

  // The readers of the two pages, each in one transaction as the page runs them; what the server draws from them is not counted. The slowest calls are named.
  it.each(["Ringkasan Owner", "Perbandingan Cabang"])("the Owner's dashboard: %s, for a day, a week and a month", async (page) => {
    const branches = (await q(`select id, name from branches where tenant_id = $1 order by name`, [w.A.tenantId])) as Parameters<typeof leagueIn>[1];
    const over: string[] = [];
    for (const periode of ["hari", "minggu", "bulan"]) {
      const ms: number[] = [], calls = new Map<string, number[]>();
      for (let i = 0; i < DASHBOARDS; i++) {
        const t = performance.now();
        await w.as(w.OWN, async (db) => {
          const timed = new Proxy(db, { get: (o, k) => (k !== "query" ? Reflect.get(o, k) : async (sql: string, args: unknown[] = []) => {
            const at = performance.now();
            try { return await o.query(sql, args); } finally {
              const name = `${/\bfrom\s+(\w+)|select\s+(\w+)/i.exec(sql)?.slice(1).find(Boolean) ?? sql.slice(0, 30)} ${args.find((x) => /^k\d+$/.test(String(x))) ?? ""}`;
              (calls.get(name) ?? calls.set(name, []).get(name)!).push(performance.now() - at);
            }
          }) });
          expect((page === "Ringkasan Owner" ? await summaryIn(timed, "owner", branches, { periode }) : await leagueIn(timed, branches, { periode })).kind).toBe("ok");
        });
        ms.push(performance.now() - t);
      }
      report(`${page} (${periode})`, ms, LIMIT.dashboard);
      const slow = [...calls].map(([name, x]) => ({ name, n: x.length / DASHBOARDS, ms: x.reduce((sum, y) => sum + y, 0) / DASHBOARDS })).sort((x, y) => y.ms - x.ms).slice(0, 5);
      console.log(`  slowest per page: ${slow.map((x) => `${x.name.trim()} ${Math.round(x.ms)} ms in ${x.n}`).join(", ")}`);
      if (percentile(ms, 95)! >= LIMIT.dashboard) over.push(periode);
    }
    expect(over).toEqual([]);
  }, 1_800_000);

  it("a booking", async () => {
    const patients = [];
    for (let i = 0; i < 20; i++) patients.push(await w.patient(w.A, w.A.b1));
    const monday = addDays(dayAt(), 7 - ((new Date(`${dayAt()}T12:00:00Z`).getUTCDay() + 6) % 7));
    const at: Date[] = [];
    for (let d = 0; at.length < RUNS && d < 7; d++) for (const s of await free(addDays(monday, d))) if (at.length === 0 || s.startsAt.getTime() >= at.at(-1)!.getTime() + 1_800_000) at.push(s.startsAt);
    const ms: number[] = [];
    for (const [i, start] of at.slice(0, RUNS).entries()) {
      const t = performance.now();
      await booking(patients[i % patients.length], start);
      ms.push(performance.now() - t);
    }
    report("booking", ms, LIMIT.booking);
    expect(ms).toHaveLength(RUNS);
    expect(percentile(ms, 95)!).toBeLessThan(LIMIT.booking);
  }, 1_800_000);

  it("the finish of a treatment, with a package session, material and commission", async () => {
    const ms: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const x = await started();
      const t = performance.now();
      await x.finish();
      ms.push(performance.now() - t);
    }
    report("treatment finish", ms, LIMIT.finish);
    expect(ms).toHaveLength(RUNS);
    expect(percentile(ms, 95)!).toBeLessThan(LIMIT.finish);
  }, 3_600_000);
});
