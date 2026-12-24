// Kampanye & Segmen and Otomasi: a refused form gives back what was typed (the form is remounted when n moves, so without it the typed
// segment, schedule or scenario was lost), an unknown outcome keeps n so the form keeps its idempotency key and the retry replays
// (HYG-AUDIT-22, the rule of lead/actions.ts). Context, pools and commands are stubbed; the SQL is proven in campaigns.test.ts and automation.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ segment: vi.fn(), schedule: vi.fn(), propose: vi.fn(), setting: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {}, redirect: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "marketing" } } })),
  appPool: vi.fn(async () => ({})),
}));
vi.mock("../../src/modules/org/context/context", () => ({ STALE_CONTEXT: "stale", staleContext: () => false }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({})) }));
vi.mock("../../src/modules/crm/campaigns/campaigns", async (real) => ({ ...(await real<object>()), saveSegment: m.segment, scheduleCampaign: m.schedule }));
vi.mock("../../src/modules/crm/automation/automation", async (real) => ({ ...(await real<object>()), proposeScenarioDraft: m.propose }));
vi.mock("../../src/modules/settings/settings", async (real) => ({ ...(await real<object>()), changeSetting: m.setting }));

const { CommandError } = await import("../../src/lib/command");
const { SettingBoundsError } = await import("../../src/modules/settings/settings");
const { CampaignError } = await import("../../src/modules/crm/campaigns/campaigns");
const { saveSegmentAction, scheduleAction } = await import("../../src/app/(app)/kampanye/actions");
const { proposeScenarioAction, saveReminderAction, saveScenarioAction } = await import("../../src/app/(app)/otomasi/actions");

const ID = "00000000-0000-7000-8000-0000000000cc";
const KEY = "00000000-0000-4000-8000-0000000000dd";
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries({ ctx_t: "t", key: KEY, ...o })) f.set(k, v); return f; };
const SCENARIO = { pengingat_on: "on", pengingat: "40", kepuasan: "9", batas_harian: "3", reason: "Uji batas" };

beforeEach(() => Object.values(m).forEach((f) => f.mockReset()));

describe("a refused form gives back what was typed", () => {
  it("segment: no criteria, and a refusal from the database; never the key or the context", async () => {
    const s = await saveSegmentAction({ n: 1 }, form({ name: "Pasien lama", visit_days: "30" }));
    expect(s).toEqual({ n: 2, error: "Pilih minimal satu kriteria segmen.", values: { name: "Pasien lama", visit_days: "30" } });
    m.segment.mockRejectedValueOnce(new CommandError("ERR_INVALID_INPUT"));
    const r = await saveSegmentAction(s, form({ name: "Pasien lama", sex: "female" }));
    expect(r).toMatchObject({ n: 3, values: { name: "Pasien lama", sex: "female" } });
  });
  it("schedule: an incomplete form", async () => {
    expect(await scheduleAction({}, form({ campaign: ID, segment: ID, template: "", date: "2026-12-30" }))).toMatchObject({ n: 1, values: { segment: ID, date: "2026-12-30" } });
    // a day that is over is named, not "Periksa kembali isian."
    m.schedule.mockRejectedValueOnce(new CampaignError("ERR_INVALID_INPUT", "scheduled_for"));
    expect(await scheduleAction({}, form({ campaign: ID, segment: ID, template: ID, date: "2020-01-01" }))).toMatchObject({ error: "Tanggal kirim mulai hari ini sampai satu tahun ke depan.", values: { date: "2020-01-01" } });
  });
  it("scenario and reminder: a value outside the bounds; an unchecked box stays absent", async () => {
    m.setting.mockRejectedValue(new SettingBoundsError("SET-19", { path: "pengingat", message: "Paling lama 30 hari." }));
    const s = await saveScenarioAction({}, form(SCENARIO));
    expect(s).toEqual({ n: 1, error: "Paling lama 30 hari.", values: SCENARIO });
    expect(await saveReminderAction({}, form({ branch: ID, h1: "09:30", sebelum: "9", reason: "Uji batas" }))).toMatchObject({ n: 1, values: { h1: "09:30", sebelum: "9" } });
  });
  it("a saved form starts again from the saved value", async () => {
    m.segment.mockResolvedValueOnce({});
    expect(await saveSegmentAction({ n: 1, values: { name: "x" } }, form({ name: "Pasien lama", sex: "female" }))).toEqual({ n: 2, ok: "Segmen disimpan." });
  });
});

describe("an unknown outcome keeps n, so the retry sends the same key", () => {
  it.each([
    ["saveSegment", () => m.segment, saveSegmentAction, { name: "Pasien lama", sex: "female" }],
    ["scheduleCampaign", () => m.schedule, scheduleAction, { campaign: ID, segment: ID, template: ID, date: "2026-12-30" }],
    ["proposeScenarioDraft", () => m.propose, proposeScenarioAction, SCENARIO],
  ] as const)("%s", async (_n, command, action, fields) => {
    command().mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));
    const s = await action({ n: 4 }, form(fields));
    expect(s.n).toBe(4);
    expect(s.error).toMatch(/belum pasti tersimpan/);
    expect(s.values).toEqual(fields);
    expect(command().mock.calls[0][1]).toBe(KEY);
  });
});
