// Isi Paket (N12): nothing is chosen for the user, and a line without a service is named, never dropped in silence.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/", useRouter: () => ({}) }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => { throw new Error("asked the database"); }), appPool: vi.fn() }));

const { contentsAction } = await import("../../src/app/(app)/kasir/paket-saldo/actions");
const { ContentsForm } = await import("../../src/app/(app)/kasir/paket-saldo/forms");
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222";
const form = (values: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ key: crypto.randomUUID(), version: A, ...values })) f.set(k, v);
  return f;
};

describe("Isi Paket form", () => {
  it("an empty package starts without a chosen service; a filled one shows its own", () => {
    const html = (rows: { service_item_id: string; count: number }[]) => renderToStaticMarkup(h(ContentsForm, { ctx: { t: "t", r: "owner", b: "" } as never, version: A, rows, services: [{ id: A, name: "Botox" }, { id: B, name: "Facial" }] }));
    expect(html([])).toContain("Pilih layanan");
    expect(html([])).not.toContain(`value="${A}" name="svc`);
    expect(html([])).not.toMatch(new RegExp(`name="svc:0"[^>]*value="${A}"`));
    expect(html([{ service_item_id: B, count: 3 }])).toContain("Facial");
  });
  it("carries what the package held when the page was opened, and keeps it through a refusal", async () => {
    const html = renderToStaticMarkup(h(ContentsForm, { ctx: { t: "t", r: "owner", b: "" } as never, version: A, rows: [{ service_item_id: B, count: 3 }], services: [{ id: B, name: "Facial" }] }));
    expect(html).toContain(`name="seen" value="${B}:3"`);
    expect(await contentsAction({ n: 1 }, form({ seen: `${B}:3`, "svc:0": B, "cnt:0": "0" }))).toEqual({ error: "Baris 1: isi jumlah sesi 1 sampai 50.", n: 1, seen: `${B}:3` });
  });
  it.each([
    ["no service in the second line", { "svc:0": A, "cnt:0": "2", "svc:1": "", "cnt:1": "5" }, "Pilih layanan di baris 2, atau hapus baris itu."],
    ["zero sessions", { "svc:0": A, "cnt:0": "0" }, "Baris 1: isi jumlah sesi 1 sampai 50."],
    ["a negative number", { "svc:0": A, "cnt:0": "-1" }, "Baris 1: isi jumlah sesi 1 sampai 50."],
    ["too many", { "svc:0": A, "cnt:0": "2", "svc:1": B, "cnt:1": "51" }, "Baris 2: isi jumlah sesi 1 sampai 50."],
    ["the same service twice", { "svc:0": A, "cnt:0": "2", "svc:1": A, "cnt:1": "1" }, "Baris 2: layanan ini sudah ada di baris lain."],
    ["nothing at all", {}, "Pilih layanan di baris 1, atau hapus baris itu."],
  ])("%s is refused at its line before anything is saved", async (_name, values, error) => {
    expect(await contentsAction({ n: 3 }, form(values))).toEqual({ error, n: 3 });
  });
});
