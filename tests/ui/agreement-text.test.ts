// The agreement with KlinikMu as a clinic reads it (0614): its own names in KlinikMu's approved text, what is missing left to write by hand,
// no claim that somebody approved it, and no page at all while there is no such text. Who may read it: tests/compliance/compliance.test.ts.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ agreement: null as null | { version: number; body: string; vendor: string | null } }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); }, redirect: () => { throw new Error("REDIRECT"); }, useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../../src/app/(app)/kepatuhan/data", () => ({
  AGREEMENT_KEY: "processor_agreement_signed",
  loadSampleHead: async () => ({ kind: "ok", head: { clinic: "PT Klinik Contoh", address: null, whatsapp: null, by: "Rani" }, agreement: io.agreement }),
}));

const { default: Page } = await import("../../src/app/(app)/kepatuhan/[kewajiban]/contoh/page");
type El = ReactElement<{ children: El; params: unknown }> & { type: (p: unknown) => Promise<ReactElement> };
const open = async () => {
  const body = (Page({ params: Promise.resolve({ kewajiban: "processor_agreement_signed" }) }) as El).props.children.props.children;
  return renderToStaticMarkup(await body.type(body.props));
};

it("no text, no page", async () => {
  await expect(open()).rejects.toThrow("NOT_FOUND");
});
it("the text carries the names of both sides; what is not known stays a line to fill in", async () => {
  io.agreement = { version: 3, body: "Perjanjian antara {{klinik.nama}}, {{klinik.alamat}}, dan {{vendor.nama}}.", vendor: null };
  const html = await open();
  expect(html).toContain("Perjanjian antara PT Klinik Contoh, ........................, dan ........................");
  expect(html).toContain("Naskah versi 3");
  expect(html).toContain("Untuk PT Klinik Contoh");
  expect(html).not.toMatch(/disetujui|penasihat hukum|—/i);
  io.agreement = { ...io.agreement, vendor: "PT Contoh Sistem" };
  expect(await open()).toContain("dan PT Contoh Sistem.");
});
