// MW-3 (0463): a ledger posting that failed ten times stops its month. The operator's script puts the named receipt back in the queue once, writes down who and
// why, the worker posts it once and the month can be locked. No group role may call it or read the record. Synthetic data (MIG-2).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
process.env.DEPLOY_ENV = "local";
const { lockPeriod } = await import("../../src/modules/accounting/ledger/ledger");
const { ledgerPostingConsumer } = await import("../../src/modules/accounting/ledger/posting");
const { recordGatewaySettlement } = await import("../../src/modules/accounting/subledgers/subledgers");
const { topUpBalance } = await import("../../src/modules/packages/packages");
const { runOutboxBatch } = await import("../../src/workers/outbox");
const { dayAt, key, packageWorld, why } = await import("../packages/package-world");

let w: Awaited<ReturnType<typeof packageWorld>>;
let id: string;
const last = () => { const d = dayAt(); const x = new Date(`${d.slice(0, 7)}-01T00:00:00Z`); x.setUTCDate(0); return x.toISOString().slice(0, 10); };
const sql = async (q: string, a: unknown[] = []) => (await w.h.admin.query(q, a)).rows;
const round = async (c = ledgerPostingConsumer) => (await runOutboxBatch(w.worker, [c], { worker: "mw3", limit: 200, leaseSeconds: 5 }))[0];
const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "src/db/receipt-retry.ts", ...args], { encoding: "utf8", env: { ...process.env, DATABASE_URL: w.h.ownerUrl() } });
  return { code: r.status, out: r.stdout + r.stderr };
};
const who = ["--operator", "Rani Pemilik Platform", "--reason", "Aturan jurnal sudah diperbaiki"];
const lock = () => why(w.as(w.FIN, (db) => lockPeriod(db, key(), last().slice(0, 7))));

beforeAll(async () => {
  w = await packageWorld();
  const pid = await w.patient(w.A, w.A.b1);
  await w.as(w.FO, (db) => topUpBalance(db, key(), pid, null, { method: "qris_manual", amount: 500_000, details: { reference: `RRN${Date.now()}` } }));
  // the payment came in last month, so that its payout can be of last month
  await sql(`alter table payments disable trigger payments_insert_only`);
  await sql(`update payments set received_at = ($2::date + time '10:00') at time zone 'Asia/Jakarta' where tenant_id = $1`, [w.A.tenantId, last()]);
  await sql(`alter table payments enable always trigger payments_insert_only`);
  while ((await round()).done > 0);
  await w.as(w.FIN, (db) => recordGatewaySettlement(db, key(), { branchId: w.A.b1, method: "qris_manual", settledOn: last(), gross: 500_000, received: 496_500, reference: "STL-MW3-1" }));
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  for (let i = 0; i < 10; i++) {
    expect((await round({ ...ledgerPostingConsumer, handle: async () => { throw new Error("aturan rusak"); } })).failed).toBe(1);
    await sql(`update event_receipts set lease_until = '-infinity' where done_at is null and consumer = 'ledger.posting' and tenant_id = $1`, [w.A.tenantId]);
  }
  error.mockRestore();
  id = (await sql(`select id from event_receipts where done_at is null and consumer = 'ledger.posting' and tenant_id = $1`, [w.A.tenantId]))[0].id;
}, 300_000);
afterAll(() => w?.close());

describe("a posting that failed ten times", () => {
  it("is no longer tried and stops the lock of its month", async () => {
    expect(await round()).toMatchObject({ done: 0, failed: 0 });
    expect(await lock()).toMatch(/^ERR_POSTING_INCOMPLETE/);
  });
  it("only the owner role puts it back; a wrong list or a missing reason changes nothing", async () => {
    for (const pool of [w.app, w.worker]) {
      await expect(pool.query(`select event_receipts_retry('ledger.posting', array[$1]::uuid[], 'Rani', 'x', 'Alasan cukup panjang')`, [id])).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query(`select * from ops_receipt_retries`)).rejects.toMatchObject({ code: "42501" });
    }
    const other = (await sql(`select id from event_receipts where done_at is not null limit 1`))[0].id;
    for (const args of [["ledger.posting", id], ["ledger.posting", id, other, ...who], ["lain", id, ...who], ["ledger.posting", "bukan-id", ...who], ["ledger.posting", id, "--operator", "Rani", "--reason", "x"]]) {
      expect(run(...args).code, args.join(" ")).toBeGreaterThan(0);
    }
    expect((await sql(`select attempts from event_receipts where id = $1`, [id]))[0].attempts).toBe(10);
    expect(await sql(`select 1 from ops_receipt_retries`)).toEqual([]);
  });
  it("the script lists it, puts it back with name and reason, it posts once and the month can be locked", async () => {
    expect(run("ledger.posting").out).toContain(`${id}  GatewaySettlementReceived`);
    expect(run("ledger.posting", id, ...who)).toEqual({ code: 0, out: "1 dikembalikan ke antrean. Worker mengambilnya pada putaran berikut.\n" });
    expect(run("ledger.posting", id, ...who).out).toContain("Ditolak, tidak ada yang diubah"); // twice
    expect(await sql(`select receipt_id, consumer, attempts, operator_name, reason from ops_receipt_retries`)).toEqual([
      { receipt_id: id, consumer: "ledger.posting", attempts: 10, operator_name: "Rani Pemilik Platform", reason: "Aturan jurnal sudah diperbaiki" }]);
    await expect(w.h.admin.query(`update ops_receipt_retries set reason = 'lain'`)).rejects.toMatchObject({ code: "42501" });
    expect(await round()).toMatchObject({ done: 1, failed: 0 });
    expect(await round()).toMatchObject({ done: 0 });
    expect(await sql(`select count(*)::int n from journal_entries where tenant_id = $1 and event = 'GatewaySettlementReceived'`, [w.A.tenantId])).toEqual([{ n: 1 }]);
    expect(run("ledger.posting").out).toBe("Tidak ada yang berhenti.\n");
    expect(await lock()).toBe("ok");
  });
  it("ships in the image", () => expect(readFileSync("Dockerfile", "utf8")).toContain("COPY src/db/receipt-retry.ts ./migrate/src/db/receipt-retry.ts"));
});
