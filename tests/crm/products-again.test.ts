// Minta Produk Lagi (0654): from the Halaman Pasien she asks for a cosmetic she had from the clinic; the desk answers and sells it as any product. Offered is
// only what the counter may sell without a prescription; no bill, no stock and no message comes of the request itself. Synthetic data (MIG-2).
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handleAftercarePost } from "../../src/app/api/v1/public/aftercare/handler";
import { publish } from "../../src/modules/catalog/catalog";
import { aftercarePage, sessionCookie, verifyAftercareOtp } from "../../src/modules/crm/aftercare/aftercare";
import { answerRequest, makePageLink, pageRequests, requestSale } from "../../src/modules/crm/patient-page/links";
import { type Again, askProducts } from "../../src/modules/crm/patient-page/page";
import { mergePatients } from "../../src/modules/patients/merge/merge";
import { saveItem } from "../../src/modules/inventory/stock";
import { code, dayAt, key, type P, packageWorld, type PackageWorld, why } from "../packages/package-world";

let w: PackageWorld, CS: P, n = 0;
let cream: string, serum: string, drug: string, device: string;
const q = async (sql: string, args: unknown[] = []) => (await w.h.admin.query(sql, args)).rows;

async function product(c: string, name: string, registrationNo: string, price = 150_000) {
  const item = (await w.as(w.OWN, (db) => publish(db, { kind: "product", code: c }, { name, tax_category: "non_object", tax_basis: "Barang", normal_price: price } as never, "Produk"))).itemId;
  await w.as(w.PH, (db) => saveItem(db, key(), null, { catalogItemId: item, unit: "tube", storage: "ruang", highValue: false, active: true, registrationNo } as never));
  return item;
}
/** A past handover, without its bill: that flow is not under test. */
async function handed(pid: string, item: string, days = 20, branch = w.A.b1) {
  const c = w.h.admin;
  try {
    await c.query("set session_replication_role = replica");
    await c.query("alter table dispensings disable trigger dispensings_guard");
    await c.query(`insert into dispensings (tenant_id, branch_id, patient_id, invoice_line_id, stock_item_id, quantity, state, prepared_at, prepared_by, prepare_key, depot_id, handed_at, handed_by, hand_key, checks)
      select $1, $2, $3, $4, si.id, 1, 'handed', $6, $7, $8, (select id from depots where tenant_id = $1 and branch_id = $2 and is_default), $6, $7, $9, '{}'::jsonb from stock_items si where si.tenant_id = $1 and si.catalog_item_id = $5`,
      [w.A.tenantId, branch, pid, key(), item, new Date(Date.now() - days * 86_400_000), w.PH.staffId, `pk-${key()}`, `hk-${key()}`]);
  } finally {
    await c.query("alter table dispensings enable always trigger dispensings_guard");
    await c.query("set session_replication_role = origin");
  }
}
async function patient(...items: string[]) {
  const id = await w.patient(w.A, w.A.b1, `Pasien Produk ${++n}`);
  await q(`insert into contact_points (tenant_id, patient_id, kind, value) values ($1, $2, 'phone', $3)`, [w.A.tenantId, id, `+6285822${100000 + n}`]);
  for (const i of items) await handed(id, i);
  const l = await w.as(w.FO, (db) => makePageLink(db, key(), id));
  if (!l.shown) throw new Error("link");
  const token = l.path.replace("/aftercare/", ""), r = await verifyAftercareOtp(w.app, token, l.code);
  if (!r.ok) throw new Error(r.reason);
  return { id, who: { token, session: r.sessionToken } };
}
type Who = { token: string; session: string };
const page = async (who: Who) => { const p = await aftercarePage(w.app, who.token, who.session); if (p.state !== "verified" || !p.page) throw new Error(p.state); return p.page; };
const want = (item: string, quantity = 1, o: Partial<Again> = {}): Again => ({ branch_id: w.A.b1, items: [{ item_id: item, quantity }], ...o });

beforeAll(async () => {
  w = await packageWorld();
  CS = await w.person(w.A, "central_cs");
  cream = await product("PL-CRM", "Krim Pelembap", "NA18200100123"); serum = await product("PL-SRM", "Serum Cerah", "NA18200100124", 200_000);
  drug = await product("PL-OBT", "Salep Bebas", "DTL1234567890A1"); device = await product("PL-ALT", "Alat Rumah", "AKL20501234567");
}, 300_000);
afterAll(() => w?.close());

describe("what is offered", () => {
  it("only cosmetics she had within half a year, at the price of the branch today; no medicine, no device, nothing she never had", async () => {
    const { id, who } = await patient(cream, drug, device);
    await handed(id, serum, 200);
    const p = await page(who);
    expect(p.again).toEqual([expect.objectContaining({ id: w.A.b1, items: [{ item_id: cream, code: "PL-CRM", name: "Krim Pelembap", price: 150_000 }] })]);
    for (const [item] of [[drug], [device], [serum]]) expect(await why(askProducts(w.app, who, key(), want(item)))).toBe("ERR_VERSION_CONFLICT:product_gone");
    expect((await page((await patient()).who)).again).toEqual([]);
  });
  it("another branch stands there once it is on the site; one that left the site does not", async () => {
    const { who } = await patient(cream);
    expect((await page(who)).again.map((b) => b.id)).toEqual([w.A.b1]);
    expect(await why(askProducts(w.app, who, key(), want(cream, 1, { branch_id: w.A.b2 })))).toBe("ERR_VERSION_CONFLICT:product_gone");
    await q(`update branches set publish_from = now() - interval '1 day' where id = $1`, [w.A.b2]);
    expect((await page(who)).again.map((b) => b.id)).toEqual([w.A.b1, w.A.b2]); // hers first
    await q(`update branches set publish_until = now() - interval '1 hour' where id = $1`, [w.A.b2]);
    expect((await page(who)).again.map((b) => b.id)).toEqual([w.A.b1]);
    await q(`update branches set publish_from = null, publish_until = null where id = $1`, [w.A.b2]);
  });
  it("a product that became a prescription item, ended its number, was switched off or was called back is no longer offered", async () => {
    const { id, who } = await patient(serum);
    const offered = async () => (await page(who)).again.length;
    expect(await offered()).toBe(1);
    const set = async (sql: string) => { const c = w.h.admin; try { await c.query("set session_replication_role = replica"); await c.query(`update stock_items set ${sql} where tenant_id = $1 and catalog_item_id = $2`, [w.A.tenantId, serum]); } finally { await c.query("set session_replication_role = origin"); } };
    await q(`alter table stock_items disable trigger user`);
    try {
      await set("active = false"); expect(await offered()).toBe(0);
      await set("active = true, registration_until = current_date - 2"); expect(await offered()).toBe(0);
      await set("registration_until = null"); expect(await offered()).toBe(1);
      await set("registration_no = 'DKL1234567890A1'"); expect(await offered()).toBe(0);
      await set("registration_no = 'NA18200100124'"); expect(await offered()).toBe(1);
      // the tube she has is of a batch the maker called back: the clinic speaks with her first
      await q("set session_replication_role = replica");
      try {
        const b = (await q(`insert into stock_batches (tenant_id, branch_id, item_id, batch_no, expiry, quantity) select $1, $2, id, 'TARIK-1', '2099-01-01', 0 from stock_items where tenant_id = $1 and catalog_item_id = $3 returning id`, [w.A.tenantId, w.A.b1, serum]))[0].id;
        await q(`alter table stock_batches disable trigger user`);
        await q(`insert into dispensing_lines (tenant_id, branch_id, dispensing_id, batch_id, quantity) select $1, $2, id, $3, 1 from dispensings where patient_id = $4`, [w.A.tenantId, w.A.b1, b, id]);
        await q(`update stock_batches set state = 'recalled', hold_reason = 'Ditarik produsen', held_by = $2, held_at = now() where id = $1`, [b, w.PH.staffId]);
      } finally { await q("set session_replication_role = origin"); }
      expect(await offered()).toBe(0);
    } finally { await q(`alter table stock_items enable trigger user`); }
  });
});

describe("the request", () => {
  it("is one request however often it is pressed; nothing is billed or taken from stock; the desk answers and sells it", async () => {
    const { id, who } = await patient(cream, serum);
    const counts = async () => (await q(`select (select count(*) from invoices)::int i, (select count(*) from dispensings)::int d, (select count(*) from outbound_messages)::int m`))[0];
    const before = await counts();
    const k = key(), ask: Again = { branch_id: w.A.b1, items: [{ item_id: cream, quantity: 2 }, { item_id: serum, quantity: 1 }], wish_on: dayAt(2), note: "Sore ya" };
    const made = await askProducts(w.app, who, k, ask);
    expect(await askProducts(w.app, who, k, { ...ask, items: [...ask.items].reverse() })).toBe(made);
    expect(await why(askProducts(w.app, who, k, { ...ask, items: [{ item_id: cream, quantity: 3 }] }))).toBe("ERR_VERSION_CONFLICT:sent_before");
    expect(await why(askProducts(w.app, who, key(), want(serum)))).toBe("ERR_VERSION_CONFLICT:product_waiting");
    expect(await counts()).toEqual(before);
    expect((await page(who)).requests[0]).toMatchObject({ id: made, kind: "produk", done: false, wish_on: dayAt(2), note: "Sore ya", items: [{ name: "Krim Pelembap", quantity: 2 }, { name: "Serum Cerah", quantity: 1 }] });
    expect((await q(`select recipient_role r from notifications where subject_id = $1 order by 1`, [made])).map((r) => r.r)).toEqual(["central_cs", "fo_cashier", "manager"]);
    // the desk of the branch: what to sell and to whom; no other branch, clinic or role
    expect((await w.as(w.FO, (db) => pageRequests(db))).find((r) => r.id === made)).toMatchObject({ kind: "produk", items: [{ quantity: 2 }, { quantity: 1 }] });
    expect(await w.as(w.FO, (db) => requestSale(db, made))).toMatchObject({ patient: { id }, items: [{ item_id: cream, code: "PL-CRM", quantity: 2 }, { item_id: serum, quantity: 1 }] });
    for (const by of [w.FO2, w.BMGR]) expect(await w.as(by, (db) => requestSale(db, made))).toBeNull();
    for (const by of [CS, w.DOC, w.BC]) expect(await code(w.as(by, (db) => requestSale(db, made)))).toBe("ERR_FORBIDDEN");
    expect(await why(w.as(w.FO, (db) => answerRequest(db, key(), made, "")))).toBe("ERR_INVALID_INPUT:answer_needed");
    await w.as(w.FO, (db) => answerRequest(db, key(), made, "Sudah kami siapkan sampai Sabtu."));
    expect((await page(who)).requests[0]).toMatchObject({ done: true, answer: "Sudah kami siapkan sampai Sabtu." });
    expect(await w.as(w.FO, (db) => requestSale(db, made))).toMatchObject({ patient: { id } }); // she comes for it later
    await askProducts(w.app, who, key(), want(cream)); // and may ask again
  });
  it("two presses at once make one; wrong amounts, days and a closed page are refused", async () => {
    const { who } = await patient(cream);
    const out = await Promise.all([why(askProducts(w.app, who, key(), want(cream))), why(askProducts(w.app, who, key(), want(cream)))]);
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:product_waiting", "ok"]);
    const other = (await patient(cream)).who;
    for (const bad of [0, 6, 1.5, -1]) expect(await why(askProducts(w.app, other, key(), want(cream, bad)))).toBe("ERR_INVALID_INPUT:items");
    expect(await why(askProducts(w.app, other, key(), { ...want(cream), items: [] }))).toBe("ERR_INVALID_INPUT:items");
    expect(await why(askProducts(w.app, other, key(), { ...want(cream), items: [{ item_id: cream, quantity: 1 }, { item_id: cream.toUpperCase(), quantity: 1 }] }))).toBe("ERR_INVALID_INPUT:items");
    for (const on of [dayAt(-1), dayAt(40)]) expect(await why(askProducts(w.app, other, key(), want(cream, 1, { wish_on: on })))).toBe("ERR_INVALID_INPUT:wish_on");
    expect(await why(askProducts(w.app, { ...other, session: "x".repeat(43) }, key(), want(cream)))).toBe("ERR_FORBIDDEN:session");
  });
  it("a merged record is the same person: her open request counts, and the same press again gives it back", async () => {
    const old = await patient(cream), kept = await patient(cream), k = key(), RO = await w.person(w.A, "records_officer");
    const made = await askProducts(w.app, old.who, k, want(cream));
    await w.as(RO, (db) => mergePatients(db, key(), kept.id, old.id, "Pasien yang sama, terdaftar dua kali"));
    expect((await page(kept.who)).requests).toHaveLength(1);
    expect(await why(askProducts(w.app, kept.who, key(), want(cream)))).toBe("ERR_VERSION_CONFLICT:product_waiting");
    expect(await askProducts(w.app, kept.who, k, want(cream))).toBe(made);
  });
  it("a branch or a product of another clinic is refused", async () => {
    const { who } = await patient(cream);
    const foreign = await w.as(w.BOWN, (db) => publish(db, { kind: "product", code: "PL-CRM" }, { name: "Krim Klinik Lain", tax_category: "non_object", tax_basis: "Barang", normal_price: 150_000 } as never, "Produk"));
    expect(await why(askProducts(w.app, who, key(), want(cream, 1, { branch_id: w.B.b1 })))).toBe("ERR_VERSION_CONFLICT:product_gone");
    expect(await why(askProducts(w.app, who, key(), want(key())))).toBe("ERR_VERSION_CONFLICT:product_gone");
    expect(await why(askProducts(w.app, who, key(), want(foreign.itemId)))).toBe("ERR_VERSION_CONFLICT:product_gone");
    expect((await page(who)).requests).toEqual([]);
    await askProducts(w.app, who, key(), want(cream));
    expect((await page(who)).requests).toHaveLength(1);
  });
  it("the page's own address takes it and answers in words", async () => {
    const { who } = await patient(cream);
    const env = { DEPLOY_ENV: "local", BOOKING_HOST: "booking.localhost:3000" };
    const post = async (body: object) => (await handleAftercarePost(new NextRequest("http://booking.localhost:3000/api/v1/public/aftercare", { method: "POST", body: JSON.stringify({ token: who.token, action: "products", ...body }),
      headers: { "content-type": "application/json", origin: "http://booking.localhost:3000", host: env.BOOKING_HOST, "sec-fetch-site": "same-origin", cookie: `${sessionCookie(who.token)}=${who.session}` } }), w.app, { env })).json();
    expect(await post({ key: key(), branch: w.A.b1, items: [{ item: cream, quantity: 9 }] })).toMatchObject({ ok: false, error: "Pilih dulu produknya, masing-masing 1 sampai 5 buah." });
    for (const bad of [{ date: "2027-02-31" }, { date: "besok" }, { date: "0000-01-01" }, { date: 5 }, { items: [{ item: cream, quantity: true }] }, { items: [{ item: cream, quantity: [2] }] }, { items: [{ item: "krim", quantity: 1 }] }, { items: [null] }])
      expect(await post({ key: key(), branch: w.A.b1, items: [{ item: cream, quantity: 1 }], ...bad })).toMatchObject({ error: "Aksi tidak dikenali." });
    expect((await page(who)).requests).toEqual([]);
    expect(await post({ key: key(), branch: w.A.b1, items: [{ item: cream, quantity: 1 }], date: dayAt(1) })).toEqual({ ok: true });
    expect(await post({ key: key(), branch: w.A.b1, items: [{ item: cream, quantity: 1 }] })).toMatchObject({ ok: false, again: true, error: "Permintaan produk Anda sebelumnya masih menunggu klinik." });
  });
});
