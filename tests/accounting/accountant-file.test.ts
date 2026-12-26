// MF-9 Berkas Akuntan: one ZIP per month with every file and a list of totals, one export for RATE-5; the bookkeeper's own account numbers.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accountantFile, monthDays, sumOf } from "../../src/modules/accounting/file/month";
import { accountNumbers, setAccountNumbers, unnumbered } from "../../src/modules/accounting/file/numbers";
import { EXPORT_KINDS } from "../../src/modules/accounting/subledgers/subledgers";
import { exportAllowance } from "../../src/modules/export/allowance";
import { dayAt, key, packageWorld, type PackageWorld, type P, why } from "../packages/package-world";

let w: PackageWorld;
const month = dayAt().slice(0, 7);
const file = (who: P) => w.as(who, async (db) => { await exportAllowance(db); return accountantFile(db, month, (k) => k); });
const text = (zip: Uint8Array) => Buffer.from(zip).toString("utf8"); // stored, not compressed

beforeAll(async () => {
  w = await packageWorld();
  const item = await w.packageItem("AK-1", 1_800_000, [{ serviceItemId: w.facial, count: 3 }]);
  await w.sell(w.FO, await w.patient(w.A, w.A.b1), item, 700_000);
  // the first posting makes the list of accounts; here it is made by hand for both clinics
  for (const t of [w.A, w.B]) await w.h.admin.query(`insert into ledger_accounts (tenant_id, key, label, class, system) values ($1, 'bank', 'Bank', 'asset', 'system'), ($1, 'revenue_treatment', 'Pendapatan tindakan', 'revenue', 'system') on conflict do nothing`, [t.tenantId]);
}, 300_000);
afterAll(async () => { await w?.close(); });

describe("Nomor Akun Akuntan", () => {
  it("Owner and Finance keep them; only changes are written, the second press writes nothing", async () => {
    const k = key();
    expect(await w.as(w.FIN, (db) => setAccountNumbers(db, k, { bank: "1102.01", revenue_treatment: null }))).toEqual({ changed: 1, replayed: false });
    expect(await w.as(w.FIN, (db) => setAccountNumbers(db, k, { bank: "1102.01", revenue_treatment: null }))).toEqual({ changed: 1, replayed: true });
    expect((await w.as(w.OWN, (db) => setAccountNumbers(db, key(), { bank: "1102.01" }))).changed).toBe(0);
    const { from, to } = monthDays(month);
    const rows = await w.as(w.AU, (db) => accountNumbers(db, from, to));
    expect(rows.find((r) => r.key === "bank")).toMatchObject({ label: "Bank", number: "1102.01" });
    expect(unnumbered([{ key: "a", label: "A", class: "asset", number: null, used: true }, { key: "b", label: "B", class: "asset", number: null, used: false }]).map((r) => r.key)).toEqual(["a"]);
    await w.as(w.OWN, (db) => setAccountNumbers(db, key(), { bank: null }));
    expect((await w.as(w.OWN, (db) => accountNumbers(db, from, to))).find((r) => r.key === "bank")!.number).toBeNull();
    expect(Number((await w.h.admin.query(`select count(*) n from ledger_account_numbers where tenant_id = $1`, [w.A.tenantId])).rows[0].n)).toBe(2); // the history stays
  });
  it("refuses other roles, a number that cannot be one, an unknown account; another clinic keeps its own", async () => {
    expect(await why(w.as(w.AU, (db) => setAccountNumbers(db, key(), { bank: "1" })))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.MGR, (db) => setAccountNumbers(db, key(), { bank: "1" })))).toContain("ERR_FORBIDDEN");
    expect(await why(w.as(w.OWN, (db) => setAccountNumbers(db, key(), { bank: "=1+1" })))).toContain("ERR_INVALID_INPUT");
    expect(await why(w.as(w.OWN, (db) => setAccountNumbers(db, key(), { tidak_ada: "1" })))).toContain("ERR_NOT_FOUND");
    await w.as(w.OWN, (db) => setAccountNumbers(db, key(), { bank: "1102" }));
    const { from, to } = monthDays(month);
    expect((await w.as(w.BOWN, (db) => accountNumbers(db, from, to))).find((r) => r.key === "bank")!.number).toBeNull();
  });
});

describe("Berkas Akuntan", () => {
  it("holds every file with its rows and sum, says why the journal is missing, and names no patient", async () => {
    const { zip, parts } = await file(w.FIN);
    expect(parts.map((p) => p.path).filter(Boolean)).toHaveLength(EXPORT_KINDS.length + 2);
    expect(parts.find((p) => p.path === `payments-${month}.csv`)).toMatchObject({ rows: 1, total: 700_000 });
    expect(parts.find((p) => p.what === "Jurnal")).toMatchObject({ path: "", note: expect.stringContaining("Tidak ada") });
    expect(parts.find((p) => p.path === `stock-${month}.csv`)!.total).toBeNull();
    const t = text(zip);
    for (const p of [`daftar-isi-${month}.csv`, `invoice-lines-${month}.csv`, `hasil-tindakan-${month}.csv`]) expect(t).toContain(p);
    expect(t).not.toContain("Pasien Paket");
  });
  it("counts as one export: five in five minutes, the sixth is refused", async () => {
    for (let i = 0; i < 4; i++) await file(w.FIN); // with the one above: five
    expect(await why(file(w.FIN))).toContain("ERR_RATE_LIMITED");
  });
  it("is for Finance: the journal refuses the others", async () => {
    for (const p of [w.OWN, w.AU, w.MGR, w.FO]) expect(await why(file(p)), p.role).toContain("ERR_FORBIDDEN");
  });
  it("sums the column jumlah and leaves out the total rows of a file", () => {
    expect(sumOf("commissions", [["tanggal", "jumlah"], ["2026-12-01", "10"], ["2026-12-02", "-3"], ["total", "7"]])).toBe(7);
    expect(sumOf("stock", [["tanggal", "jumlah"], ["2026-12-01", "10"]])).toBeNull();
    expect(monthDays("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
});
