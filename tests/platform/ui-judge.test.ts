// HYG-AUDIT-92 (NFR-4 / GAP-13): the browser-run judge fails a flow whose value is false, or an object or array with a false member (a
// failure detail or [check, detail] pair recorded in place of false); other values pass, measurement objects such as public-pixels'
// {hits, cookiePath} and lists of text included.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const judge = (report: unknown, rc = "0") => {
  const dir = mkdtempSync(join(tmpdir(), "ui-judge-"));
  writeFileSync(join(dir, "report.json"), JSON.stringify(report));
  try {
    execFileSync(process.execPath, ["scripts/ui-judge.mjs", dir, rc], { encoding: "utf8" });
    return 0;
  } catch (e) {
    return (e as { status: number }).status;
  }
};
const clean = { layout: {}, console: [] };

describe("ui-judge", () => {
  it("passes true flows, recorded values and measurement objects", () => {
    expect(judge({ ...clean, flow: [["a", true], ["url", "/x"], ["count", 3], ["pixels", { hits: 1, cookiePath: "/" }], ["lines", ["a", "b"]], ["pair", [true, "x"]]] })).toBe(0);
  });
  it("fails a false flow", () => {
    expect(judge({ ...clean, flow: [["a", true], ["b", false]] })).toBe(1);
  });
  it("fails an object or array flow with a false member", () => {
    expect(judge({ ...clean, flow: [["detail", { a: true, b: false }]] })).toBe(1);
    expect(judge({ ...clean, flow: [["pair", [false, "Gagal keluar"]]] })).toBe(1); // e.g. shell.spec's [url check, alert text]
  });
  it("fails a malformed flow entry, an unrecorded console, an error and a spec exit", () => {
    expect(judge({ ...clean, flow: ["oops"] })).toBe(1);
    expect(judge({ layout: {}, flow: [] })).toBe(1);
    expect(judge({ ...clean, flow: [], error: "boom" })).toBe(1);
    expect(judge({ ...clean, flow: [] }, "1")).toBe(1);
  });
  it("counts every console error but the machine's own network change", () => {
    const changed = "owner 390 /jadwal: Failed to load resource: net::ERR_NETWORK_CHANGED";
    expect(judge({ ...clean, flow: [], console: [changed] })).toBe(0);
    expect(judge({ ...clean, flow: [["a", false]], console: [changed] })).toBe(1);
    expect(judge({ ...clean, flow: [], console: [changed, "Failed to load resource: net::ERR_CONNECTION_REFUSED"] })).toBe(1);
  });
  it("fails a bad layout and a missing report", () => {
    expect(judge({ ...clean, flow: [], layout: { "x-390": { overflowX: 12 } } })).toBe(1);
    const empty = mkdtempSync(join(tmpdir(), "ui-judge-"));
    let status = 0;
    try { execFileSync(process.execPath, ["scripts/ui-judge.mjs", empty, "0"], { encoding: "utf8" }); } catch (e) { status = (e as { status: number }).status; }
    expect(status).toBe(1);
  });
});
