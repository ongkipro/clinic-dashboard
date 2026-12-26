// The three daily scans of one clinic (outside review 25 Dec, packet 056): one that fails does not silence the other two, and the clinic is reported once.
import { expect, it, vi } from "vitest";
import { runStockAlertScan } from "../../src/modules/inventory/alerts/alerts";

it("a failing alert scan leaves the registration and transfer scans running", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const ran: string[] = [];
  const query = async (sql: string) => {
    if (sql.includes("stock_alert_tenants")) return { rows: [{ id: "c1" }, { id: "c2" }] };
    ran.push(/select (\w+)/.exec(sql)![1]);
    if (ran.length === 1) throw Object.assign(new Error("numeric field overflow"), { code: "22003" });
    return { rows: [{ n: 1 }] };
  };
  await expect(runStockAlertScan({ query } as never)).rejects.toMatchObject({ failed: [{ tenantId: "c1", code: "22003" }] });
  expect(ran).toEqual([...Array(2)].flatMap(() => ["stock_alert_scan_tenant", "stock_registration_scan_tenant", "transfer_difference_scan_tenant"]));
});
