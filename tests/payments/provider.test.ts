// Data Penyedia (0655, DEC-376): the owner types in what the payment provider gave. The keys are sealed per clinic and never answered back; nothing here opens
// online payment. Synthetic data (MIG-2); no network.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decryptField } from "../../src/lib/keys/envelope";
import { requireKekRing, tenantKeys } from "../../src/lib/keys/runtime";
import { KEY_PURPOSE, providerDetails, saveProviderDetails } from "../../src/modules/payments/provider";
import { bpsOf, type KeyName, missing, type ProviderInput, readProvider } from "../../src/modules/payments/provider-labels";
import { code, key, type P, packageWorld, type PackageWorld, type T, why } from "../packages/package-world";

const SECRET = "SB-synthetic-server-key-1", HOOK = "synthetic-webhook-secret-1";
const base: ProviderInput = { providerName: "Penyedia Uji", merchantId: "M-001", clientKey: "CK-1", mode: "sandbox", channels: ["qris", "va"], fees: { qris: { bps: 70, flat: 0 }, va: { bps: 0, flat: 4000 } },
  bankName: "Bank Uji", accountNo: "1234567890", accountName: "PT Paket Sintetis", settleDays: 1, paperState: "in_progress", agreementNo: null, agreementOn: null, note: null };
let w: PackageWorld, OTHER: P;
const row = async (t: T) => (await w.h.admin.query(`select * from payment_provider_details where tenant_id = $1`, [t.tenantId])).rows[0];
const save = (by: P, version: number, x: Partial<ProviderInput> = {}, keys: Partial<Record<KeyName, string | null>> = {}, k = key()) =>
  w.as(by, (db) => saveProviderDetails(db, by.tenantId, k, version, { ...base, ...x }, keys));

beforeAll(async () => { w = await packageWorld(); OTHER = await w.person(w.B, "owner"); }, 300_000);
afterAll(() => w?.close());

describe("the data of the provider", () => {
  it("is saved in parts; a key is sealed, only its day is shown, and it is nowhere in clear", async () => {
    expect(await w.as(w.OWN, providerDetails)).toBeNull();
    expect(await save(w.OWN, 0, { merchantId: null, channels: [], fees: {}, bankName: null, accountNo: null, accountName: null, settleDays: null })).toEqual({ version: 1, dropped: false });
    expect(await save(w.OWN, 1, {}, { secret_key: SECRET, webhook_secret: HOOK })).toEqual({ version: 2, dropped: false });
    const v = (await w.as(w.OWN, providerDetails))!;
    expect(v).toMatchObject({ ...base, version: 2, keys: { secret_key: expect.any(String), webhook_secret: expect.any(String) } });
    expect(JSON.stringify(v)).not.toMatch(/v1\.|synthetic/);
    expect(missing(v)).toEqual(["Perjanjian yang sudah ditandatangani"]);
    const d = await row(w.A), open = await w.as(w.OWN, (db) => tenantKeys(db, w.A.tenantId));
    expect(decryptField(requireKekRing(), open!, KEY_PURPOSE.secret_key, d.sealed.secret_key.v)).toBe(SECRET);
    expect(() => decryptField(requireKekRing(), open!, KEY_PURPOSE.webhook_secret, d.sealed.secret_key.v)).toThrow();
    for (const t of ["payment_provider_details", "idempotency_records", "audit_events"])
      expect((await w.h.admin.query(`select count(*)::int n from ${t} x where to_jsonb(x)::text like any ($1)`, [[`%${SECRET}%`, `%${HOOK}%`]])).rows[0].n).toBe(0);
  });
  it("a kept key stays, a removed one goes, and another merchant or mode drops the old keys", async () => {
    const was = (await row(w.A)).sealed;
    await save(w.OWN, 2, { note: "Kontak: tim uji" });
    expect((await row(w.A)).sealed).toEqual(was);
    await save(w.OWN, 3, {}, { webhook_secret: null });
    expect(Object.keys((await row(w.A)).sealed)).toEqual(["secret_key"]);
    expect(await save(w.OWN, 4, { mode: "production" }, { webhook_secret: HOOK })).toEqual({ version: 5, dropped: true });
    expect(Object.keys((await row(w.A)).sealed)).toEqual(["webhook_secret"]);
  });
  it("one press twice saves once; an old form and the same press with another key are refused", async () => {
    const k = key();
    await save(w.OWN, 5, { mode: "production" }, { secret_key: SECRET }, k);
    expect(await save(w.OWN, 5, { mode: "production" }, { secret_key: SECRET }, k)).toEqual({ version: 6, dropped: false });
    expect(await why(save(w.OWN, 5, { mode: "production" }, { secret_key: `${SECRET}x` }, k))).toBe("ERR_IDEMPOTENCY_CONFLICT:");
    expect(await why(save(w.OWN, 5))).toBe("ERR_VERSION_CONFLICT:changed");
    const two = await Promise.all([why(save(w.OWN, 6, { mode: "production" })), why(save(w.OWN, 6, { mode: "production" }))]);
    expect(two.sort()).toEqual(["ERR_VERSION_CONFLICT:changed", "ok"]);
  });
  it("only the owner reads or writes it; another clinic sees and changes its own alone", async () => {
    for (const by of [w.FIN, w.FO, w.AU, w.BMGR]) {
      expect(await code(w.as(by, providerDetails))).toBe("ERR_FORBIDDEN");
      expect(await code(save(by, 7))).toBe("ERR_FORBIDDEN");
    }
    const before = await row(w.A);
    expect(await w.as(OTHER, providerDetails)).toBeNull();
    // the first save of a clinic has no row to wait for: two at once still make one
    const first = () => why(save(OTHER, 0, { providerName: "Penyedia Lain" }, { secret_key: SECRET }));
    expect((await Promise.all([first(), first()])).sort()).toEqual(["ERR_VERSION_CONFLICT:changed", "ok"]);
    expect(await row(w.A)).toEqual(before);
    expect((await row(w.B)).sealed.secret_key.v).not.toBe(before.sealed.secret_key.v);
    expect(await w.as(w.OWN, (db) => db.query("select 1 from payment_provider_details").then(() => "read", (e) => e.code))).toBe("42501");
  });
  it("the database refuses a readable key, a fee of no channel and wrong numbers", async () => {
    const raw = (p: object, keys: object = {}) => w.as(OTHER, (db) => db.query(`select payment_provider_save($1, $2, 1)`, [JSON.stringify(p), JSON.stringify(keys)]).then(() => "ok", (e) => e.message));
    const p = { provider_name: "Penyedia Lain", mode: "sandbox", channels: ["qris"], fees: {}, paper_state: "none" };
    for (const keys of [{ secret_key: SECRET }, { secret_key: 1 }, { secret_key: { v: "v1.1.a.b.c" } }]) expect(await raw(p, keys)).toBe("ERR_INVALID_INPUT: key");
    for (const fees of [{ qris: { bps: "0", flat: "0" } }, { qris: 1 }]) expect(await raw({ ...p, fees })).toBe("ERR_INVALID_INPUT: fees");
    for (const x of [{ provider_name: { x: 1 } }, { provider_name: "\t\n" }, { provider_name: "Nama\nLain" }, { settle_days: "1" }, { settle_days: 1.5 }, { agreement_on: "2026-02-31" }, { agreement_on: "besok" }, { agreement_on: "2101-01-01" }, { channels: [1] }, { note: 5 }, { note: "a\u001bb" }])
      expect(await raw({ ...p, ...x })).toBe("ERR_INVALID_INPUT: field");
    expect(await raw(p, { other: null })).toBe("ERR_INVALID_INPUT: shape");
    expect(await raw({ ...p, tenant_id: w.A.tenantId })).toBe("ERR_INVALID_INPUT: shape");
    for (const fees of [{ va: { bps: 1, flat: 0 } }, { qris: { bps: 1001, flat: 0 } }, { qris: { bps: -1, flat: 0 } }, { qris: { bps: 1.5, flat: 0 } }, { qris: { bps: 1 } }]) expect(await raw({ ...p, fees })).toBe("ERR_INVALID_INPUT: fees");
    for (const x of [{ mode: "live" }, { account_no: "12 34" }, { settle_days: 31 }, { channels: ["cash"] }, { provider_name: "" }]) expect(await raw({ ...p, ...x })).toBe("ERR_INVALID_INPUT: field");
    expect(await raw({ ...p, note: "satu\r\n\tdua" })).toBe("ok"); // a note may have lines
  });
  it("a suspended clinic reads its data and changes nothing", async () => {
    await w.h.admin.query(`update tenants_registry set lifecycle_state = 'suspended' where id = $1`, [w.B.tenantId]);
    expect(await why(save(OTHER, 1))).toMatch(/^ERR_TENANT_SUSPENDED/);
    expect((await w.as(OTHER, providerDetails))?.providerName).toBe("Penyedia Lain");
  });
  it("switches nothing on", async () => {
    expect((await w.h.admin.query(`select count(*)::int n from payment_port_configs`)).rows[0].n).toBe(0);
    const audit = (await w.h.admin.query(`select reason_code r from audit_events where object_kind = 'payment_provider' and tenant_id = $1 order by seq`, [w.A.tenantId])).rows.map((x) => x.r);
    expect(audit).toEqual(["payment_provider_saved", "payment_provider_account_changed", "payment_provider_saved", "payment_provider_keys_changed", "payment_provider_keys_changed", "payment_provider_keys_changed", "payment_provider_saved"]);
  });
});

describe("the form", () => {
  const form = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries({ provider_name: "Penyedia Uji", mode: "sandbox", paper_state: "none", ...o })) for (const x of [v].flat()) f.append(k, x); return f; };
  it("reads fees, spaces in an account number and only the keys that change", () => {
    expect(readProvider(form({ channel: ["va", "qris", "cash"], bps_qris: "0,7", flat_va: "Rp4.000", account_no: "123 456-7890", secret_key: ` ${SECRET} `, remove_webhook_secret: "on" }))).toEqual({
      keys: { secret_key: SECRET, webhook_secret: null }, x: expect.objectContaining({ channels: ["qris", "va"], fees: { qris: { bps: 70, flat: 0 }, va: { bps: 0, flat: 4000 } }, accountNo: "1234567890", merchantId: null }) });
  });
  it("refuses a day that is none and a sign that cannot be typed", () => {
    for (const o of [{ agreement_on: "2026-02-31" }, { merchant_id: "M\u00001" }, { note: "a\u0000b" }] as Record<string, string>[]) expect("fields" in readProvider(form(o))).toBe(true);
    expect("x" in readProvider(form({ note: "baris satu\nbaris dua", agreement_on: "2026-12-27" }))).toBe(true);
  });
  it("names every wrong field and repeats no key", () => {
    const r = readProvider(form({ provider_name: "", mode: "toString", channel: "qris", bps_qris: "11", flat_qris: "-5", account_no: "12a", settle_days: "31", agreement_on: "2101-01-01", secret_key: "two words here", private_key: "short" }));
    expect("fields" in r && Object.keys(r.fields).sort()).toEqual(["account_no", "agreement_on", "bps_qris", "flat_qris", "mode", "private_key", "provider_name", "secret_key", "settle_days"]);
    expect(JSON.stringify(r)).not.toContain("two words");
  });
  it("reads a percentage as hundredths", () => {
    expect(["", "0,7", "0.75", "2 %", "10", "10,01", "abc", "1,234"].map(bpsOf)).toEqual([0, 70, 75, 200, 1000, null, null, null]);
  });
});
