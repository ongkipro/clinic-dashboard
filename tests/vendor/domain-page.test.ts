// Konsol Pengelola › Situs Klinik › Domain: switches to WorkRow at 64em so the action buttons stay whole on tablet and small laptop widths.
// No database: the gate and consoleDomains are replaced, the page is the real one.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ConsoleDomain } from "../../src/modules/public-site/domains/db";

const ROW: ConsoleDomain = {
  id: "0193a000-0000-7000-8000-000000000011", tenant_id: "0193a000-0000-7000-8000-000000000012", clinic: "PT Klinik Sintetis",
  name: "www.klinik-sintetis.test", domain: "klinik-sintetis.test", state: "checking", reason: null, main: true, was_active: false,
  since: "2026-12-28T03:00:00Z", deadline: null, created_at: "2026-12-28T03:00:00Z", next_check: null, probe_ok_at: "2026-12-28T03:05:00Z",
  provider: null, ssl: null, provider_error: null, slot: 1, turnstile_ok: false, hand_scope: null, hand_by: null, hand_at: null,
  hand_ok_by: null, hand_ok_at: null, mine: false, step: "record", stop_note: null,
};

vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => "/vendor/domain" }));
vi.mock("../../src/app/vendor/_lib/server", () => ({
  consoleGate: async () => ({ kind: "ok", caller: {}, user: { staffId: "s", name: "Staf Sintetis", roles: ["platform_owner"] } }), vendorPool: async () => ({}), call: async () => ({ ok: true, data: { rows: [] } }),
}));
vi.mock("../../src/modules/public-site/domains/db", async (orig) => ({
  ...(await orig<object>()),
  consoleDomains: async () => ({ ok: true, data: { rows: [ROW], slots: 5, names: 0 } }),
}));

import DomainPage from "../../src/app/vendor/domain/page";

describe("Domain page table threshold", () => {
  it("switches to WorkRow below 64em and keeps the action button in both table and row list", async () => {
    const html = renderToStaticMarkup(await DomainPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("@min-[64em]:block");
    expect(html).not.toContain("@min-[40em]:block");
    const table = /<table[\s\S]*?<\/table>/.exec(html)?.[0] ?? "";
    const rowItem = /<li[^>]*data-work="[^"]*"[\s\S]*?<\/li>/.exec(html)?.[0] ?? "";
    expect(table).toContain("Catat Sudah Dipasang");
    expect(rowItem).toContain("Catat Sudah Dipasang");
  });
});
