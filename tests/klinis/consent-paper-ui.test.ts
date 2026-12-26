// P23 on screen (0271): who explained, the written withdrawal, the consent rules, the photo area and the notice for a patient under 18. What each button
// sends, what it says when it cannot, and what a page never shows. No database.
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommandError } from "../../src/lib/command";

const m = vi.hoisted(() => ({ explain: vi.fn(), rule: vi.fn(), sign: vi.fn(), notes: vi.fn(), area: vi.fn(), add: vi.fn(), stale: vi.fn(() => false) }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../../src/modules/org/context/store", () => ({ requestContext: vi.fn(async () => ({ kind: "ok", active: { context: { actingRole: "doctor", activeBranchId: "b", tenantId: "t" } } })), appPool: vi.fn(async () => ({})) }));
vi.mock("../../src/modules/org/context/context", async (real) => ({ ...(await real<object>()), STALE_CONTEXT: "stale", staleContext: m.stale }));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: vi.fn(async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({ query: async () => ({ rows: [] }) })) }));
vi.mock("../../src/modules/clinical/consent/rules", () => ({ confirmExplanation: m.explain, setConsentRule: m.rule, signWithdrawal: m.sign, visitNotes: m.notes }));
vi.mock("../../src/modules/clinical/media/media", async (real) => ({ ...(await real<object>()), setMediaArea: m.area, addMedia: m.add }));

const { explainAction, ruleAction, withdrawalAction } = await import("../../src/app/(app)/persetujuan-tindakan/paper-actions");
const { areaAction } = await import("../../src/app/(app)/pemeriksaan/_media/area-actions");
const { uploadAction } = await import("../../src/app/(app)/pemeriksaan/_media/actions");
const { areaReady, noArea } = await import("../../src/app/(app)/pemeriksaan/_media/labels");
const { ExplainBox } = await import("../../src/app/(app)/persetujuan-tindakan/[visitId]/explain");
const { MinorNote } = await import("../../src/app/(app)/persetujuan-tindakan/minor-note");

const ID = () => randomUUID();
const HASH = "a".repeat(64);
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.append(k, v); return f; };
const refused = (code: CommandError["code"], reason: string) => Object.assign(new CommandError(code), { reason });
beforeEach(() => { for (const f of Object.values(m)) f.mockReset(); m.stale.mockReturnValue(false); });

describe("Saya Sudah Menjelaskan", () => {
  const [item, other] = [ID(), ID()];
  const base = { key: ID(), visit: ID(), plan: ID(), base_hash: HASH };
  it("sends the hash of the text on the screen and only the filled products", async () => {
    m.explain.mockResolvedValue({});
    expect((await explainAction({}, form({ ...base, [`scope_${item}`]: " Produk uji, dahi ", [`scope_${other}`]: "", scope_x: "bukan" }))).ok).toBe("Penjelasan dikonfirmasi.");
    expect(m.explain.mock.calls[0].slice(1)).toEqual([base.key, { visitId: base.visit, planId: base.plan, baseHash: HASH, scopes: { [item]: "Produk uji, dahi" } }]);
  });
  it.each([["explain_credential", "STR atau SIP"], ["plan_changed", "Muat ulang"], ["scope", "produk dan area"]])("says why not: %s", async (reason, words) => {
    m.explain.mockRejectedValueOnce(refused(reason === "scope" ? "ERR_VALIDATION" : "ERR_VERSION_CONFLICT", reason));
    expect((await explainAction({}, form(base))).error).toContain(words);
  });
  const text = (o: object) => ({ content_hash: HASH, base_hash: HASH, rule: false, can_explain: true, explained: null, items: [{ plan_item_id: item, name: "Filler Uji", risky: true, scope: null }], ...o }) as never;
  const box = (o: object, doctor = true, at: string | null = null, signed = false) => renderToStaticMarkup(createElement(ExplainBox, { ctx: { tenant: "t" } as never, visit: base.visit, plan: base.plan, text: text(o), doctor, at, signed }));
  it("with the old text it warns and asks for no product; with the new text the signature waits and the product is asked", () => {
    expect(box({})).toContain("Belum ada dokter yang mengonfirmasi");
    expect(box({})).not.toContain("Produk dan area");
    expect(box({ rule: true })).toContain("Tanda tangan menunggu dokter");
    expect(box({ rule: true })).toContain("Produk dan area: Filler Uji");
  });
  it("a nurse sees the state without a button; a doctor without STR or SIP is told so; a confirmed text names who and when", () => {
    expect(box({ can_explain: false }, false)).not.toContain("<button");
    expect(box({ can_explain: false })).toContain("STR atau SIP");
    expect(box({ explained: { by: "dr. Uji", at: "2026-12-24T01:00:00Z", mine: true } }, true, "24 Des 2026 08.00")).toContain("Dijelaskan oleh dr. Uji, 24 Des 2026 08.00");
  });
});

describe("after the signature (0276)", () => {
  const item = { plan_item_id: ID(), name: "Filler Uji", risky: true, scope: "Produk uji, dahi" };
  const box = (o: object, signed: boolean) => renderToStaticMarkup(createElement(ExplainBox, { ctx: { t: "t", r: "doctor", b: "b" } as never, visit: ID(), plan: ID(), doctor: true, at: null, signed,
    text: { content_hash: HASH, base_hash: HASH, rule: true, can_explain: true, explained: null, items: [item], ...o } as never }));
  it("the doctor can still name another product or area, starting from what was signed, and reads what follows", () => {
    const html = box({}, true);
    for (const x of ["Ubah produk atau area", "Produk uji, dahi", "pasien menandatangani teks yang baru"]) expect(html).toContain(x);
    expect(html).not.toContain("Tanda tangan menunggu dokter");
    expect(box({ can_explain: false }, true)).not.toContain("<button");
  });
  it("who explained is asked to let somebody else take the signature", () => {
    const explained = { by: "dr. Uji", at: "2026-12-24T01:00:00Z" };
    expect(box({ explained: { ...explained, mine: true }, witness: false }, false)).toContain("Belum ada saksi. Minta perawat");
    expect(box({ rule: false, witness: false }, false)).toContain("Dokter mengonfirmasi penjelasannya dulu");
    expect(box({ explained: { ...explained, mine: false }, witness: true }, false)).not.toContain("Belum ada saksi");
  });
});

describe("Penarikan Tertulis and Aturan Persetujuan", () => {
  it("a withdrawal needs a signature, or a reason why there is none", async () => {
    const b = { key: ID(), consent: ID(), hash: HASH };
    expect((await withdrawalAction({}, form({ ...b, mode: "signed", signature: "" }))).error).toContain("Tanda tangan");
    expect((await withdrawalAction({}, form({ ...b, mode: "unsigned", unsigned_reason: "x" }))).error).toContain("alasan");
    expect(m.sign).not.toHaveBeenCalled();
    m.sign.mockResolvedValue({});
    await withdrawalAction({}, form({ ...b, mode: "signed", signature: PNG, unsigned_reason: "sisa ketikan" }));
    expect(m.sign.mock.calls[0][2]).toEqual({ consentId: b.consent, expectedHash: HASH, signature: Buffer.from("iVBORw0KGgo=", "base64") });
  });
  it("the new text starts only with the responsible doctor's name, date and tick; it goes off with a reason alone", async () => {
    const b = { key: ID(), rule: "text", reason: "Uji aturan" };
    expect((await ruleAction({}, form({ ...b, mode: "on", from: "2027-01-01" }))).error).toContain("dokter penanggung jawab");
    expect((await ruleAction({}, form({ ...b, mode: "on", from: "2027-01-01", responsible: "dr. Uji" }))).error).toContain("tanggal");
    expect((await ruleAction({}, form({ ...b, mode: "on", from: "2027-01-01", responsible: "dr. Uji", responsible_on: "2026-12-24" }))).error).toContain("Centang");
    expect(m.rule).not.toHaveBeenCalled();
    m.rule.mockResolvedValue({});
    expect((await ruleAction({}, form({ ...b, mode: "off", from: "2027-01-01" }))).ok).toBe("Aturan disimpan.");
    expect(m.rule.mock.calls[0][3]).toMatchObject({ rule: "text", from: null });
  });
});

describe("photo area", () => {
  it("nothing is chosen beforehand where there is a choice, and an intimate photo waits for its three answers", () => {
    expect(noArea(["face"]).area).toBe("face");
    expect(areaReady(noArea(["face", "body", "intimate"]))).toBe(false);
    expect(areaReady({ area: "intimate", agreed: true, noFace: true, companion: "" })).toBe(false);
    expect(areaReady({ area: "intimate", agreed: true, noFace: true, companion: "declined" })).toBe(true);
  });
  it("the server refuses an upload without an area, or an intimate one without the answers", async () => {
    const b = { key: ID(), visit: ID(), patient: ID(), angle: "depan", path: `/pemeriksaan/${ID()}` };
    expect((await uploadAction({}, form(b))).error).toBe("Pilih yang terlihat di foto.");
    expect((await uploadAction({}, form({ ...b, area: "intimate", agreed: "1" }))).error).toContain("persetujuan lisan");
    expect(m.add).not.toHaveBeenCalled();
  });
  it("a name is saved once per key and an unknown one is refused", async () => {
    const b = { key: ID(), media: ID(), path: `/pemeriksaan/${ID()}` };
    expect((await areaAction({}, form({ ...b, area: "lain" }))).error).toContain("Pilih");
    m.area.mockResolvedValue({});
    expect((await areaAction({}, form({ ...b, area: "body" }))).ok).toBe("Tanda foto disimpan.");
    expect(m.area.mock.calls[0].slice(1)).toEqual([b.key, b.media, "body"]);
  });
});

describe("Pasien di bawah 18 tahun", () => {
  it("stands only for a minor, and names filler and toxin when they are planned", async () => {
    m.notes.mockResolvedValueOnce({ minor: false, cosmetic: [], unwritten: [], rule: false });
    expect(await MinorNote({ visit: ID() })).toBeNull();
    m.notes.mockResolvedValueOnce({ minor: true, cosmetic: ["Filler Uji"], unwritten: [], rule: false });
    const html = renderToStaticMarkup((await MinorNote({ visit: ID() }))!);
    expect(html).toContain("Pasien di bawah 18 tahun");
    expect(html).toContain("Filler Uji: tidak ditawarkan untuk penampilan");
  });
});
