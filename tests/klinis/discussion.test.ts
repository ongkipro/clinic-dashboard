// Pendampingan, after the doctor: a package session held for the visit reaches Ruang Tindakan only when the doctor's plan names the treatment,
// so the BC is told when it does not (walk of 24 Dec 2026: session held, treatment room empty, no page said why).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), useActionState: () => [{}, () => undefined, false] }));
vi.mock("../../src/app/(app)/pendampingan/choices-actions", () => ({ packageAction: vi.fn(), noPurchaseAction: vi.fn(), withdrawNoPurchaseAction: vi.fn() }));
const { DiscussionEnd } = await import("../../src/app/(app)/pendampingan/discussion");

describe("a session held for the visit", () => {
  const visit = { id: "v", closed: false, doctor: "done", selection: "not_started" };
  const choices = { visit_id: "v", sessions: [{ service_item_id: "facial", name: "Facial Glow", count: 1 }], packages: [], no_purchase: null };
  const show = (planned: string[] | null, over = {}) => renderToStaticMarkup(createElement(DiscussionEnd, { ctx: { tenantId: "t", actingRole: "bc", branchId: "b" }, visit: { ...visit, ...over }, choices, offered: [], tz: "Asia/Jakarta", planned } as never));
  const HINT = "Facial Glow belum ada di rencana dokter, jadi Ruang Tindakan belum bisa memulainya.";
  it("names the treatment the doctor has not planned", () => expect(show([])).toContain(HINT));
  it("says nothing when it is planned, when the plan was not read and once the visit is closed", () => {
    for (const out of [show(["facial"]), show(null), show([], { closed: true })]) expect(out).not.toContain("belum ada di rencana dokter");
  });
});
