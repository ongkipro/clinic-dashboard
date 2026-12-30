// Check overlap with a pending read, independent of database or runner speed.
import { setImmediate } from "node:timers/promises";
import { beforeEach, expect, it, vi } from "vitest";
import { PlanNow } from "../../src/app/(app)/pasien/[id]/overview-part";
import OwnerPage from "../../src/app/(app)/ringkasan/owner/page";
import TenantPage from "../../src/app/vendor/tenant/[id]/page";
import { loadShell } from "../../src/components/shell/data";

let pending = 0, peak = 0, queries = 0;
async function panel<T>(value: T) {
  peak = Math.max(peak, ++pending);
  await setImmediate();
  pending--;
  return value;
}
beforeEach(() => { peak = 0; queries = 0; });

const shellMock = vi.hoisted(() => ({
  activeBranchId: null as string | null,
  tenantWide: false,
  setAccent: null as string | null,
  accents: [] as string[],
  look: null as { key: string | null; logo: string | null; icon?: string | null; accent: string | null } | Error | null,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => ({
    kind: "ok",
    active: {
      context: { actingRole: "doctor", activeBranchId: shellMock.activeBranchId },
      tenantWide: shellMock.tenantWide,
      roles: ["doctor"],
      branches: [],
      clinic: {},
      clinics: [],
    },
  }),
  appPool: async () => ({}),
}));
vi.mock("../../src/components/shell/counts", () => ({ menuCounts: async () => ({}) }));
vi.mock("../../src/lib/log", () => ({ logFailure: vi.fn() }));
vi.mock("../../src/db/rls/context", () => ({
  withTenantContext: async (_pool: unknown, _ctx: unknown, read: (db: unknown) => Promise<unknown>) => read({
    query: async (sql: string) => {
      queries++;
      await panel(null);
      if (sql.includes("photo_files")) throw new Error("photos unavailable");
      if (sql.includes("sign_in_key_for")) {
        if (shellMock.look instanceof Error) throw shellMock.look;
        return { rows: [shellMock.look ?? { key: null, logo: null, accent: null }] };
      }
      if (sql.includes("patient_plans")) return { rows: [{ r: { today: "2026-12-29", plans: [], states: {}, extras: {} } }] };
      if (sql.includes("package_sessions_left")) return { rows: [{ r: [] }] };
      return { rows: [{ work: 2, state: "onboarding", n: 3, accent: shellMock.setAccent, accents: shellMock.accents }] };
    },
  }),
}));

beforeEach(() => {
  shellMock.activeBranchId = null;
  shellMock.tenantWide = false;
  shellMock.setAccent = null;
  shellMock.accents = [];
  shellMock.look = null;
});

it("the staff shell overlaps three independent reads in three queries and keeps the bell and clinic state on photo failure", async () => {
  const shell = await loadShell({ counts: true });
  expect(shell).toMatchObject({ kind: "ok", context: { counts: { notifications: 2 }, notOpen: true, clinicBranches: 3 } });
  expect(peak).toBe(3);
  expect(queries).toBe(3);
});

it("with an active branch the shell overlaps three reads, the look on the connection of the count, and resolves logo, icon and accent (SET-1 over look, default falls back to look, failure keeps SET-1)", async () => {
  shellMock.activeBranchId = "b1";
  shellMock.setAccent = "#0A6E86";
  shellMock.look = { key: "k123", logo: "logo.png", icon: "icon.png", accent: "#8A2E5C" };
  const fromLook = await loadShell({ counts: true });
  expect(fromLook).toMatchObject({ kind: "ok", context: { accent: "#8A2E5C", logo: "/masuk/klinik/k123/logo.png", logoIcon: "/masuk/klinik/k123/icon.png" } });
  expect(peak).toBe(3);
  expect(queries).toBe(4);

  // the clinic went back to the default in SET-1: the colour that the look still keeps from then is over
  shellMock.accents = ["#8A2E5C", "#0A6E86"];
  const takenBack = await loadShell({ counts: true });
  expect(takenBack.kind === "ok" && [takenBack.context.accent, takenBack.context.logo]).toEqual([undefined, "/masuk/klinik/k123/logo.png"]);
  shellMock.accents = [];

  peak = 0; queries = 0;
  shellMock.setAccent = "#1F4E79";
  shellMock.look = { key: "k123", logo: "logo.png", accent: "#8A2E5C" };
  const fromSetting = await loadShell({ counts: true });
  expect(fromSetting).toMatchObject({ kind: "ok", context: { accent: "#1F4E79", logo: "/masuk/klinik/k123/logo.png" } });

  peak = 0; queries = 0;
  shellMock.setAccent = "#1F4E79";
  shellMock.look = new Error("logo unavailable");
  const failedLogo = await loadShell({ counts: true });
  expect(failedLogo).toMatchObject({ kind: "ok", context: { counts: { notifications: 2 }, notOpen: true, clinicBranches: 3, accent: "#1F4E79" } });
  expect(failedLogo.kind === "ok" && failedLogo.context.logo).toBeUndefined();
});

vi.mock("../../src/app/(app)/ringkasan/owner/data", () => ({
  loadSummary: async ({ cabang }: { cabang?: string }) => ({
    kind: "ok", data: { attention: [] }, scope: { filtered: !!cabang }, periods: { kind: "bulan", cur: {} },
  }),
  loadSetup: () => panel([]), loadGoLive: () => panel(null),
}));

it("Owner loads both setup panels together, only for the consolidated view", async () => {
  const open = (q: Record<string, string>) => {
    const body = OwnerPage({ searchParams: Promise.resolve(q) }).props.children.props.children;
    return body.type(body.props);
  };
  await open({ cabang: "a" });
  expect(peak).toBe(0);
  await open({});
  expect(peak).toBe(2);
});

const id = "0193a000-0000-7000-8000-000000000001";
let role: string;
vi.mock("../../src/app/vendor/_lib/server", () => ({
  consoleGate: async () => ({ kind: "ok", caller: {}, user: { roles: [role] } }),
  vendorPool: async () => ({
    query: async (sql: string) => {
      if (sql.includes("vendor_console_tenant_detail")) {
        return { rows: [{ r: { ok: true, id, my_roles: [role], name: "Klinik Uji", state: "live",
          created_at: "2026-01-01", history: [], invitations: [], branches: [] } }] };
      }
      return panel({ rows: [{ r: { ok: false } }] });
    },
  }),
}));

it("a named clinic starts independent vendor panels together, including WhatsApp only for support here", async () => {
  role = "vendor_auditor";
  await TenantPage({ params: Promise.resolve({ id }) });
  expect(peak).toBe(2);
  role = "support";
  await TenantPage({ params: Promise.resolve({ id }) });
  expect(peak).toBe(3);
});

it("Profil Pasien overview overlaps active plans and remaining package sessions", async () => {
  await PlanNow({ role: "doctor", patient: id, branch: null });
  expect(peak).toBe(2);
});
