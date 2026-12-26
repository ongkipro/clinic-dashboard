// Ekspor Jurnal and Ekspor Coretax: a refusal answers its status in short words, and a browser that followed the link goes back to its page
// with the reason (as tests/accounting/subledgers-export-route.test.ts checks for Kewajiban). The request layer and the two readers are
// replaced; nothing reaches a database. The database half (who may export, the audit rows): ledger.test.ts and coretax.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LedgerError } from "../../src/modules/accounting/ledger/ledger";

const io = vi.hoisted(() => ({ calls: 0, answer: {} as unknown, fail: null as null | string, signedIn: true, limited: false }));
vi.mock("../../src/modules/org/context/store", () => ({
  requestContext: async () => (io.signedIn ? { kind: "ok", active: { context: { tenantId: "t", actingRole: "finance" } } } : { kind: "redirect", to: "/masuk" }),
  appPool: async () => ({}),
}));
vi.mock("../../src/db/rls/context", () => ({ withTenantContext: async (_p: unknown, _c: unknown, fn: (db: unknown) => unknown) => fn({}) }));
const reader = async () => {
  io.calls += 1;
  if (io.fail) throw new LedgerError(io.fail as never, "x");
  return io.answer;
};
vi.mock("../../src/modules/export/allowance", async () => {
  const { CommandError } = await import("../../src/lib/command");
  return { exportAllowance: async () => { if (io.limited) throw new CommandError("ERR_RATE_LIMITED"); } };
});
vi.mock("../../src/modules/accounting/ledger/ledger", async (orig) => ({ ...(await orig<object>()), exportJournal: () => reader() }));
vi.mock("../../src/modules/accounting/coretax/coretax", async (orig) => ({ ...(await orig<object>()), exportCoretax: () => reader() }));

const journal = await import("../../src/app/(app)/keuangan/buku-besar/ekspor/route");
const coretax = await import("../../src/app/(app)/keuangan/pajak/ekspor/route");
const { EXPORT_REFUSAL: JOURNAL } = await import("../../src/app/(app)/keuangan/buku-besar/labels");
const { EXPORT_REFUSAL: CORETAX, REFUSED } = await import("../../src/app/(app)/keuangan/pajak/labels");

const HTML = { accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
const PAGES = [
  { name: "jurnal", get: journal.GET, path: "/keuangan/buku-besar", good: "dari=2026-01-01&sampai=2026-01-31", bad: "dari=//evil.test&sampai=%3Cscript%3E", words: JOURNAL },
  { name: "coretax", get: coretax.GET, path: "/keuangan/pajak", good: "masa=2026-01&dokumen=retail", bad: "masa=//evil.test&dokumen=%3Cscript%3E", words: CORETAX },
];

beforeEach(() => { io.calls = 0; io.fail = null; io.answer = {}; io.signedIn = true; io.limited = false; });

describe.each(PAGES)("$name", ({ get, path, good, bad, words }) => {
  const ask = (q: string, headers?: Record<string, string>) => get(new Request(`http://app.test${path}/ekspor?${q}`, { headers }));
  const back = async (q: string) => {
    const r = await ask(q, HTML);
    expect(r.status, q).toBe(303);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const to = new URL(r.headers.get("location")!, "http://app.test");
    expect([to.origin, to.pathname]).toEqual(["http://app.test", path]);
    return to.searchParams;
  };
  const kept = (q: string) => [...new URLSearchParams(q)].filter(([k]) => k !== "dokumen");

  it("unusable input is refused before the reader; nothing of it travels back", async () => {
    expect((await ask(bad)).status).toBe(400);
    expect([...(await back(bad))]).toEqual([["ekspor", "isian"]]);
    expect(io.calls).toBe(0);
  });
  it("the sixth download in 5 minutes is 429 before the reader; a browser goes back and reads why", async () => {
    io.limited = true;
    expect((await ask(good)).status).toBe(429);
    expect([...(await back(good))]).toEqual([...kept(good), ["ekspor", "batas"]]);
    expect(io.calls).toBe(0);
    expect(words.batas).toMatch(/^Ekspor tidak dibuat: .*5 menit/);
  });
  it("the reader's refusals keep their status, and a browser gets the reason beside the period it asked for", async () => {
    for (const [code, status, why] of [["ERR_INVALID_INPUT", 400, "isian"], ["ERR_FORBIDDEN", 403, "akses"], ["ERR_NOT_FOUND", 404, "data"]] as const) {
      io.fail = code;
      expect((await ask(good)).status, code).toBe(status);
      const q = await back(good);
      expect([...q], code).toEqual([...kept(good), ["ekspor", why]]);
      expect(words[why], why).toMatch(/^Ekspor tidak dibuat/);
    }
    io.fail = null;
    io.signedIn = false;
    expect((await ask(good)).status).toBe(404);
    expect((await back(good)).get("ekspor")).toBe("data");
  });
});

it("jurnal: the closed gate says what is missing in plain words", async () => {
  for (const [refused, why] of [["posting_map_unsigned", "pemetaan"], ["ledger_not_activated", "aktivasi"]] as const) {
    io.answer = { ok: false, refused };
    const [p] = PAGES;
    const plain = await p.get(new Request(`http://app.test${p.path}/ekspor?${p.good}`));
    expect([plain.status, await plain.text()]).toEqual([409, JOURNAL[why]]);
    const r = await p.get(new Request(`http://app.test${p.path}/ekspor?${p.good}`, { headers: HTML }));
    expect(r.headers.get("location")).toBe(`${p.path}?dari=2026-01-01&sampai=2026-01-31&ekspor=${why}`);
    expect(JOURNAL[why]).not.toMatch(/posting map|_/i);
  }
});

it("coretax: every refusal of the database has its words on the page", async () => {
  const [, p] = PAGES;
  for (const refused of Object.keys(REFUSED)) {
    io.answer = { ok: false, refused, ...(refused === "gate_closed" ? { missing: ["Saran pajak"] } : {}) };
    const plain = await p.get(new Request(`http://app.test${p.path}/ekspor?${p.good}`));
    expect(plain.status, refused).toBe(409);
    expect(await plain.text()).toContain(REFUSED[refused as keyof typeof REFUSED]);
    const r = await p.get(new Request(`http://app.test${p.path}/ekspor?${p.good}`, { headers: HTML }));
    const q = new URL(r.headers.get("location")!, "http://app.test").searchParams;
    expect([...q.keys()], refused).toEqual(["masa", "ekspor"]);
    expect(CORETAX[q.get("ekspor")!], refused).toContain(REFUSED[refused as keyof typeof REFUSED]);
  }
});

it("a good export is still a download", async () => {
  io.answer = { ok: true, csv: "a,b\r\n" };
  expect((await PAGES[0].get(new Request(`http://app.test/x?${PAGES[0].good}`, { headers: HTML }))).headers.get("content-disposition")).toMatch(/^attachment; filename="jurnal-/);
  io.answer = { ok: true, xml: "<x/>", sha256: "0" };
  expect((await PAGES[1].get(new Request(`http://app.test/x?${PAGES[1].good}`, { headers: HTML }))).headers.get("content-disposition")).toMatch(/^attachment; filename="coretax-digunggung-/);
});
