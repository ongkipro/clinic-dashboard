// Every page of the console that is not for all roles: a role outside its row reads "Anda tidak memiliki akses" and no reader runs, below the menu too
// (Buat Baru, one clinic, one bill). The roles are written out here (19 §3, IAM-10); a new page has to be named, with its roles or as open to all.
// No database: the gate and the pool are replaced.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { VENDOR_ROLE_LABEL } from "../../src/app/vendor/_lib/roles";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Role = "platform_owner" | "onboarding" | "support" | "vendor_finance" | "vendor_auditor";
const io = vi.hoisted(() => ({ role: "" as string, asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => undefined }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<object>()), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../src/app/vendor/_lib/sign-out", () => ({ VendorSignOut: () => null }));
vi.mock("../../src/app/vendor/_lib/server", () => {
  const pool = async () => ({ query: async () => { io.asked += 1; return { rows: [] }; }, connect: async () => { io.asked += 1; throw new Error("no database here"); } });
  return {
    consoleGate: async () => ({ kind: "ok", caller: { token: "t", ip: "203.0.113.7" }, user: { staffId: "s", name: "Staf Vendor", roles: [io.role] } }),
    call: async () => { io.asked += 1; return { ok: true, data: { rows: [] } }; }, vendorPool: pool, operatorPool: pool, vendorOrigin: () => "https://vendor.test.local",
  };
});

const ALL: Role[] = ["platform_owner", "onboarding", "support", "vendor_finance", "vendor_auditor"];
const MONEY: Role[] = ["platform_owner", "vendor_finance", "vendor_auditor"], START: Role[] = ["platform_owner", "onboarding"], CARE: Role[] = ["platform_owner", "onboarding", "support"];
const OWNER: Role[] = ["platform_owner"];
const PAGES: Record<string, Role[]> = {
  "onboarding": START, "onboarding/[id]": START, "pengajuan-demo": START, "pengajuan-demo/[id]": START, "pengajuan-demo/baru": START, "tenant/baru": START,
  "tagihan": MONEY, "tagihan/[id]": MONEY, "tagihan/pengaturan": MONEY, "tagihan/[id]/cetak/[invoice]": MONEY,
  "gangguan/baru": ["platform_owner", "support"], "kesehatan": ["platform_owner", "support"], "domain": CARE, "sambungan-api": CARE, "pemulihan": CARE, "pemulihan/ajukan": CARE,
  "sesi": ["platform_owner", "onboarding", "support", "vendor_auditor"], "sesi/[id]": ["support", "onboarding"], "audit": ["platform_owner", "vendor_auditor"],
  "tim": OWNER, "profil": OWNER, "templat": OWNER, "flag": OWNER, "desain-situs": OWNER,
};
// Every signed-in role, or a page before the sign-in; integrasi only sends on to Kesehatan Sistem.
const OPEN = ["", "tenant", "tenant/[id]", "gangguan", "gangguan/[id]", "keamanan", "integrasi", "[...rest]", "masuk", "masuk/bantuan", "masuk/autentikator-baru", "aktifkan-2fa", "pulihkan", "undangan", "verifikasi"];
const ROOT = join(import.meta.dirname, "../../src/app/vendor");
const ID = "0193a000-0000-7000-8000-000000000001";

beforeEach(() => { io.asked = 0; });

describe("roles of the console pages", () => {
  it("names every page there is, once", () => {
    const there = readdirSync(ROOT, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)page\.tsx$/.test(f)).map((f) => f.replace(/\/?page\.tsx$/, ""));
    expect([...Object.keys(PAGES), ...OPEN].sort()).toEqual(there.sort());
  });
  it.each(Object.entries(PAGES))("/vendor/%s refuses every other role before anything is read", async (path, roles) => {
    expect(existsSync(join(ROOT, path, "page.tsx"))).toBe(true);
    const { default: Page } = (await import(join(ROOT, path, "page.tsx"))) as { default: (p: unknown) => Promise<React.ReactNode> };
    for (const role of ALL.filter((r) => !roles.includes(r))) {
      io.role = role;
      const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ id: ID, invoice: ID }), searchParams: Promise.resolve({}) }));
      expect(html, role).toContain(path === "tenant/baru" ? "Hanya peran Penyiapan Klinik atau Pemilik Platform yang bisa menambahkan klinik." : "Anda tidak memiliki akses");
      expect(/<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "", role).not.toMatch(/<(form|input|textarea)\b/);
      expect(/Halaman ini untuk peran [^.]*/.exec(html)?.[0] ?? "", "the sentence names nobody it refuses").not.toContain(VENDOR_ROLE_LABEL[role]);
      expect(io.asked, role).toBe(0);
    }
  });
});
