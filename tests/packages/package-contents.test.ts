// N12: which packages are still empty, and what a package holds, as the catalogue pages show it. The cashier refuses to sell an empty one.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publish } from "../../src/modules/catalog/catalog";
import { issueKasirInvoice, openKasirInvoice } from "../../src/modules/cashier/kasir/kasir";
import { contentsMark, emptyPackageVersions, packageVersionRows } from "../../src/modules/packages/contents";
import { packageContents, PackageContentsChanged, setPackageContents } from "../../src/modules/packages/packages";
import { key, packageWorld, type PackageWorld, type P, why } from "./package-world";
import { meet } from "../support/held";

let w: PackageWorld;
beforeAll(async () => { w = await packageWorld(); }, 300_000);
afterAll(async () => { await w?.close(); });

const make = (who: P, code: string, clinical = false) => w.as(who, (db) => publish(db, { kind: "package", code }, {
  name: `Paket ${code}`, tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 500_000, ...(clinical ? { indications: "Uji" } : {}) } as never, "Paket baru"));
const empty = (who: P, ids: string[]) => w.as(who, async (db) => [...(await emptyPackageVersions(db, ids))]);

describe("package contents on the catalogue pages", () => {
  it("a new package is empty and cannot be sold; filled, it is neither", async () => {
    const v = await make(w.OWN, "ISI-1");
    // Every role that opens the catalogue gets the same answer, the ones that never see package_contents_get too.
    for (const who of [w.OWN, w.MGR, w.FO, w.FH, w.DOC, w.BC, w.FIN]) expect(await empty(who, [v.versionId]), who.role).toEqual([v.versionId]);
    const pid = await w.patient(w.A, w.A.b1);
    const { invoiceId } = await w.as(w.FO, (db) => openKasirInvoice(db, key(), { patientId: pid }));
    expect(await why(w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: v.itemId, quantity: 1 }])))).toBe("ERR_INVALID_INPUT:package_empty");
    const k = key();
    const rows = [{ serviceItemId: w.laser, count: 2 }, { serviceItemId: w.facial, count: 3 }];
    await w.as(w.OWN, (db) => setPackageContents(db, k, v.versionId, rows));
    await w.as(w.OWN, (db) => setPackageContents(db, k, v.versionId, rows)); // the second click
    for (const who of [w.OWN, w.FO, w.FH]) {
      expect(await empty(who, [v.versionId]), who.role).toEqual([]);
      expect(await w.as(who, (db) => packageVersionRows(db, v.versionId)), who.role).toEqual([{ service: "Laser Paket", count: 2 }, { service: "Facial Paket", count: 3 }]);
    }
    await w.as(w.FO, (db) => issueKasirInvoice(db, key(), invoiceId, [{ itemId: v.itemId, quantity: 1 }]));
  });

  it("a package that waits for its clinical review can be filled before it is sold; a new version keeps the contents", async () => {
    const v = await make(w.OWN, "ISI-2", true);
    expect(v.state).toBe("pending_review");
    await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 5 }]));
    await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [v.approvalId]));
    expect(await empty(w.OWN, [v.versionId])).toEqual([]);
    const next = await w.as(w.OWN, (db) => publish(db, { itemId: v.itemId }, { name: "Paket ISI-2", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 600_000, indications: "Uji" } as never, "Harga naik"));
    expect(await empty(w.OWN, [next.versionId])).toEqual([]);
  });

  it("another clinic reads no contents, and the manager and the cashier cannot set them", async () => {
    const v = await make(w.OWN, "ISI-3");
    await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 1 }]));
    expect(await w.as(w.BOWN, (db) => packageVersionRows(db, v.versionId))).toEqual([]);
    const set = (who: P) => why(w.as(who, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 9 }])));
    for (const who of [w.MGR, w.FO, w.FH]) expect(await set(who), who.role).toMatch(/^ERR_FORBIDDEN/);
    expect(await set(w.BOWN)).toMatch(/^ERR_NOT_FOUND/);
  });

  it("contents set while a change waits for its review are still there after the approval", async () => {
    const v = await make(w.OWN, "ISI-4");
    const wait = await w.as(w.OWN, (db) => publish(db, { itemId: v.itemId }, { name: "Paket ISI-4", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 550_000, indications: "Uji" } as never, "Tambah indikasi"));
    expect(wait.state).toBe("pending_review"); // it copied the contents of that moment: none
    await w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 4 }]));
    await w.as(w.FH, (db) => db.query(`select approval_decide($1, true, null)`, [wait.approvalId]));
    expect(await w.as(w.FO, (db) => packageVersionRows(db, wait.versionId))).toEqual([{ service: "Facial Paket", count: 4 }]);
  });

  it("a page left open on a replaced version is refused instead of saving where nobody sells; a retry of a saved one replays", async () => {
    const v = await make(w.OWN, "ISI-5");
    const k = key();
    const rows = [{ serviceItemId: w.facial, count: 2 }];
    await w.as(w.OWN, (db) => setPackageContents(db, k, v.versionId, rows));
    const next = await w.as(w.OWN, (db) => publish(db, { itemId: v.itemId }, { name: "Paket ISI-5", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 700_000 } as never, "Harga naik"));
    expect(next.state).toBe("active");
    await w.as(w.OWN, (db) => setPackageContents(db, k, v.versionId, rows)); // the answer was lost, the same form again
    expect(await why(w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: w.facial, count: 9 }])))).toBe("ERR_VERSION_CONFLICT:package_replaced");
    for (const id of [v.versionId, next.versionId]) expect(await w.as(w.FO, (db) => packageVersionRows(db, id))).toEqual([{ service: "Facial Paket", count: 2 }]);
  });

  it("two people with the same package open: the second one is told what it holds now, and only then may replace it", async () => {
    const v = await make(w.OWN, "ISI-6");
    const now = () => w.as(w.FO, (db) => packageVersionRows(db, v.versionId));
    const save = (who: P, k: string, service: string, count: number, seen?: string) => w.as(who, (db) => setPackageContents(db, k, v.versionId, [{ serviceItemId: service, count }], seen));
    const opened = contentsMark((await w.as(w.OWN, (db) => packageContents(db, v.versionId))).rows);
    const [first, second] = [key(), key()];
    await save(w.OWN, first, w.laser, 2, opened);
    await save(w.OWN, first, w.laser, 2, opened); // double click: the answer of the first one, no warning
    const refused = await save(w.OWN, second, w.facial, 7, opened).then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(PackageContentsChanged);
    const told = refused as PackageContentsChanged;
    expect([told.code, told.reason, told.rows.map((r) => [r.service, r.count])]).toEqual(["ERR_VERSION_CONFLICT", "package_contents_changed", [["Laser Paket", 2]]]);
    expect(await now()).toEqual([{ service: "Laser Paket", count: 2 }]);
    await save(w.OWN, key(), w.facial, 7, contentsMark(told.rows)); // read and pressed again
    expect(await now()).toEqual([{ service: "Facial Paket", count: 7 }]);
    await expect(save(w.OWN, key(), w.laser, 1, "")).rejects.toBeInstanceOf(PackageContentsChanged); // opened while it was still empty
    // a role or clinic that may not save hears that, not what the package holds
    expect(await why(save(w.MGR, key(), w.laser, 1, ""))).toMatch(/^ERR_FORBIDDEN/);
    expect(await why(save(w.BOWN, key(), w.laser, 1, ""))).toMatch(/^ERR_NOT_FOUND/);
  });

  it("a change that waits for its review and was filled apart is not replaced unread by a save on the package on sale", async () => {
    const v = await make(w.OWN, "ISI-8");
    const save = (version: string, service: string, count: number, seen: string) => w.as(w.OWN, (db) => setPackageContents(db, key(), version, [{ serviceItemId: service, count }], seen));
    await save(v.versionId, w.facial, 2, "");
    const wait = await w.as(w.OWN, (db) => publish(db, { itemId: v.itemId }, { name: "Paket ISI-8", tax_category: "exempt_medical", tax_basis: "Jasa medis", normal_price: 550_000, indications: "Uji" } as never, "Tambah indikasi"));
    const old = contentsMark([{ service_item_id: w.facial, count: 2 }]);
    await save(v.versionId, w.facial, 3, old); // both still hold the same: no question
    const seen = contentsMark([{ service_item_id: w.facial, count: 3 }]);
    await save(wait.versionId, w.laser, 5, seen); // somebody fills the waiting one apart
    const refused = await save(v.versionId, w.facial, 4, seen).then(() => null, (e: unknown) => e) as PackageContentsChanged;
    expect(refused).toBeInstanceOf(PackageContentsChanged);
    expect([refused.rows.map((r) => r.count), refused.waiting?.map((r) => [r.service, r.count])]).toEqual([[3], [["Laser Paket", 5]]]);
    expect(await w.as(w.FO, (db) => packageVersionRows(db, wait.versionId))).toEqual([{ service: "Laser Paket", count: 5 }]);
    await save(v.versionId, w.facial, 4, refused.mark); // read and pressed again: once is enough
    for (const id of [v.versionId, wait.versionId]) expect(await w.as(w.FO, (db) => packageVersionRows(db, id))).toEqual([{ service: "Facial Paket", count: 4 }]);
  });

  it("two saves at the same moment: one is kept, the other is told", async () => {
    const v = await make(w.OWN, "ISI-7");
    const out = await meet(w.h.admin, w.A.tenantId, () => [[w.laser, 3], [w.facial, 4]].map(([s, c]) => why(w.as(w.OWN, (db) => setPackageContents(db, key(), v.versionId, [{ serviceItemId: s as string, count: c as number }], "")))));
    expect(out.sort()).toEqual(["ERR_VERSION_CONFLICT:package_contents_changed", "ok"]);
    expect(await w.as(w.FO, (db) => packageVersionRows(db, v.versionId))).toHaveLength(1);
  });

  it("the order of the lines is no difference, a count is", () => {
    const [a, b] = [{ service_item_id: "a", count: 1 }, { service_item_id: "b", count: 2 }];
    expect(contentsMark([a, b])).toBe(contentsMark([b, a]));
    expect(contentsMark([a, b])).not.toBe(contentsMark([a, { ...b, count: 3 }]));
    expect(contentsMark([])).toBe("");
  });
});
